import { traceRooms } from '../services/planRooms';
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, Columns2, Download, LogOut, Save } from 'lucide-react';
import { createWalkSpace, type Pose } from '../services/walkSpace';
import type { buildFloorPlanModel } from '../services/floorPlanModel';
import { hasAI, renderWalkView } from '../services/geminiService';
import { buildNeuralCameraPose, LIGHTING_PRESETS, type SceneLightingPreset } from '../services/pbrMaterials';
import { DESIGN_STYLE_LABELS, type DesignStyle, type EmptySpaceLayout } from '../types';

export interface WalkRig {
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  render: () => void;
}

type Props = {
  rig: React.RefObject<WalkRig | null>;
  model: ReturnType<typeof buildFloorPlanModel>;
  layout: EmptySpaceLayout;
  heightCm: number;
  style: DesignStyle;
  lightingPreset?: SceneLightingPreset;
  realScenes?: File[];
  onSaveCapture?: (imageDataUrl: string, styleLabel: string) => void;
  exit: () => void;
};

export function Walkthrough({
  rig,
  model,
  layout,
  heightCm,
  style,
  lightingPreset = 'daylight',
  realScenes = [],
  onSaveCapture,
  exit,
}: Props) {
  const marker = useRef<SVGGElement>(null);
  const keys = useRef(new Set<string>());
  const jump = useRef<(x:number,z:number) => void>(() => {});
  const poseRef = useRef<Pose | null>(null);
  const [hint,setHint] = useState('');
  const [capture,setCapture] = useState('');
  const [capturePoseJson, setCapturePoseJson] = useState('');
  const [result,setResult] = useState('');
  const [showOriginal, setShowOriginal] = useState(false);
  const [useRealScenes, setUseRealScenes] = useState(false);
  const [savedToGallery, setSavedToGallery] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [boxes,setBoxes] = useState<EmptySpaceLayout['bounds'][]>([]);
  const paused = useRef(false);
  const b = layout.bounds;
  const width = b.maxX-b.minX, depth = b.maxY-b.minY;
  const {pieces} = model;
  const outline=React.useMemo(()=>traceRooms(layout.walls).outline,[layout.walls]);

  useEffect(() => {
    const active = rig.current;
    if (!active) return;
    const {camera,renderer,scene,render} = active;
    const canvas = renderer.domElement;
    const obstacles = scene.children.flatMap(group => {
      const isParametric = Boolean(group.userData.furnishingKey && group.userData.kind !== 'area_rug');
      const isCustomGlb = Boolean(group.userData.customGlbId);
      if (!isParametric && !isCustomGlb) return [];
      group.updateMatrixWorld(true);
      if (isCustomGlb) {
        const { min, max } = new THREE.Box3().setFromObject(group);
        if (min.y > 1.8 || max.y < 0.04) return [];
        return [{ minX: min.x * 100, minY: min.z * 100, maxX: max.x * 100, maxY: max.z * 100 }];
      }
      return group.children.flatMap(child => {
        if (!(child instanceof THREE.Mesh)) return [];
        const {min,max} = new THREE.Box3().setFromObject(child);
        if (min.y > 1.8 || max.y < 0.04) return [];
        return [{minX:min.x*100,minY:min.z*100,maxX:max.x*100,maxY:max.z*100}];
      });
    });
    setBoxes(obstacles);
    const space = createWalkSpace(b, pieces, obstacles,outline);
    let pose: Pose | null = space.spawn();
    poseRef.current = pose;
    if (!pose) setHint('找不到可站立的位置，請點小地圖空白處或校正比例。');
    const draw = () => {
      if (!pose) return;
      poseRef.current = pose;
      camera.position.set(pose.x/100, Math.min(1.55, heightCm/100-0.1), pose.z/100);
      camera.rotation.set(pose.pitch,pose.yaw,0,'YXZ');
      marker.current?.setAttribute('transform', 'translate('+pose.x+' '+pose.z+') rotate('+(-pose.yaw*180/Math.PI)+')');
      render();
    };
    jump.current = (x,z) => {
      if (!space.clear(x,z)) { setHint('這裡太靠近牆或家具，請點選空地。'); return; }
      pose = {x,z,yaw:pose?.yaw ?? 0,pitch:-0.18};
      setHint('');
      draw();
    };
    draw();
    let drag: { id:number; x:number; y:number } | null = null;
    const down = (e:PointerEvent) => {
      if (paused.current || drag) return;
      canvas.focus({preventScroll:true});
      canvas.setPointerCapture(e.pointerId);
      drag = {id:e.pointerId,x:e.clientX,y:e.clientY};
    };
    const look = (e:PointerEvent) => {
      if (!pose || !drag || e.pointerId !== drag.id) return;
      pose.yaw -= (e.clientX-drag.x)*0.005;
      pose.pitch = THREE.MathUtils.clamp(pose.pitch-(e.clientY-drag.y)*0.005,-1.25,1.25);
      drag.x=e.clientX; drag.y=e.clientY;
      draw();
    };
    const up = () => { drag = null; };
    const held = keys.current;
    const keyDown = (e:KeyboardEvent) => {
      if (e.key === 'Escape' && paused.current) return;
      if (paused.current || e.ctrlKey || e.altKey || e.metaKey ||
          (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable=true],[role=dialog]'))) return;
      if (e.key === 'Escape') { exit(); return; }
      if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) {
        e.preventDefault(); held.add(e.code);
      }
    };
    const keyUp = (e:KeyboardEvent) => { held.delete(e.code); };
    const reset = () => { held.clear(); up(); };
    let last = performance.now(), frame = 0;
    const pressed = (...names:string[]) => Number(names.some(n => held.has(n)));
    const tick = (now:number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(0.05,(now-last)/1000);
      last = now;
      if (!pose || !held.size || paused.current) return;
      const forward = pressed('KeyW','ArrowUp') - pressed('KeyS','ArrowDown');
      const side = pressed('KeyD','ArrowRight') - pressed('KeyA','ArrowLeft');
      const step = 140*dt / Math.max(1, Math.hypot(forward,side));
      const sin = Math.sin(pose.yaw), cos = Math.cos(pose.yaw);
      space.move(pose, step*(side*cos-forward*sin), step*(-forward*cos-side*sin));
      draw();
    };
    canvas.tabIndex = 0;
    canvas.style.cursor = 'grab';
    canvas.focus({preventScroll:true});
    canvas.addEventListener('pointerdown',down);
    canvas.addEventListener('pointermove',look);
    canvas.addEventListener('lostpointercapture',up);
    window.addEventListener('keydown',keyDown);
    window.addEventListener('keyup',keyUp);
    window.addEventListener('blur',reset);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      reset();
      canvas.style.cursor = '';
      canvas.removeEventListener('pointerdown',down);
      canvas.removeEventListener('pointermove',look);
      canvas.removeEventListener('lostpointercapture',up);
      window.removeEventListener('keydown',keyDown);
      window.removeEventListener('keyup',keyUp);
      window.removeEventListener('blur',reset);
    };
  }, [rig, pieces, b, heightCm, exit,outline]);

  useEffect(() => {
    if (!capture || busy) return;
    const close = (e:KeyboardEvent) => {
      if (e.key === 'Escape') { paused.current = false; setCapture(''); }
    };
    window.addEventListener('keydown',close);
    return () => window.removeEventListener('keydown',close);
  }, [capture,busy]);

  const snapshot = () => {
    const active = rig.current;
    if (!active) return;
    paused.current = true;
    keys.current.clear();
    active.renderer.render(active.scene, active.camera);
    setCapture(active.renderer.domElement.toDataURL('image/jpeg',0.93));
    if (poseRef.current) {
      const poseData = buildNeuralCameraPose({
        xCm: poseRef.current.x,
        yCm: Math.min(155, heightCm - 10),
        zCm: poseRef.current.z,
        yawRad: poseRef.current.yaw,
        pitchRad: poseRef.current.pitch,
        fovDeg: active.camera.fov,
        widthPx: active.renderer.domElement.width,
        heightPx: active.renderer.domElement.height,
      });
      setCapturePoseJson(JSON.stringify({
        camera_model: 'OPENCV',
        lighting: lightingPreset,
        style: DESIGN_STYLE_LABELS[style],
        frames: [{ file_path: 'roomwise-view.jpg', ...poseData }],
      }, null, 2));
    } else {
      setCapturePoseJson('');
    }
    setResult(''); setShowOriginal(false); setSavedToGallery(false); setError('');
  };

  const downloadPoseJson = () => {
    if (!capturePoseJson) return;
    const blob = new Blob([capturePoseJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'roomwise-nerf-camera-pose.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const generate = async () => {
    if (busy) return;
    setBusy(true); setError(''); setSavedToGallery(false);
    try {
      const rendered = await renderWalkView(capture, DESIGN_STYLE_LABELS[style], {
        lightingLabel: LIGHTING_PRESETS[lightingPreset].label,
        realScenes,
        useRealScenes,
      });
      setResult(rendered);
      setShowOriginal(false);
    }
    catch (e) { setError(e instanceof Error ? e.message : '圖片生成失敗'); }
    finally { setBusy(false); }
  };

  const button = 'rounded-xl border border-white/20 bg-neutral-950/90 px-3 py-2 text-xs font-bold text-white shadow-lg hover:bg-neutral-800';
  return <div className="pointer-events-none absolute inset-0 text-white">
    <div className="pointer-events-auto absolute left-3 top-3 rounded-xl bg-neutral-950/90 p-2 shadow-xl">
      <svg className="block w-28 cursor-crosshair rounded bg-stone-200 sm:w-40" style={{height:Math.max(65,Math.min(136,160*depth/width))}}
        aria-label="點選小地圖移動" viewBox={[b.minX,b.minY,width,depth].join(' ')}
        onClick={e => {
          const matrix = e.currentTarget.getScreenCTM();
          if (!matrix) return;
          const point = new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
          jump.current(point.x,point.y);
        }}>
        {outline.length>0 && <>
          <rect x={b.minX} y={b.minY} width={width} height={depth} fill="#57534e"/>
          <polygon points={outline.map(p=>p.x+','+p.y).join(' ')} fill="#e7e5e4"/>
        </>}
        {boxes.map((r,i)=><rect key={i} x={r.minX} y={r.minY} width={r.maxX-r.minX} height={r.maxY-r.minY} fill="#a39b91"/>)}
        {pieces.map((p,i)=>p.opening?.type === 'door' ? null :
          <rect key={i} x={-p.length/2} y={-p.thickness/2} width={p.length} height={p.thickness}
            transform={`translate(${p.x} ${p.z}) rotate(${-p.angle*180/Math.PI})`} fill={p.opening?'#0284c7':'#292524'}/>)}
        <g ref={marker}><g transform={'scale('+Math.max(width,depth)/155+')'}>
          <path d="M0 -12 L7 5 L0 2 L-7 5 Z" fill="#4f46e5" stroke="white" strokeWidth="1.5"/>
        </g></g>
      </svg>
      <p className="pt-1 text-center text-[11px]">點地圖換位置</p>
    </div>
    <div className="pointer-events-auto absolute right-3 top-3 flex flex-col gap-2">
      <button className={button} disabled={Boolean(capture)} onClick={exit}><LogOut className="mr-1 inline" size={15}/>退出漫遊</button>
      <button className={button} disabled={Boolean(capture)} onClick={snapshot}><Camera className="mr-1 inline" size={15}/>拍下視角</button>
    </div>
    <div className="pointer-events-auto absolute bottom-3 left-3 grid touch-none select-none grid-cols-3 gap-1">
      {([['KeyW','向前',ArrowUp],['KeyA','向左',ArrowLeft],['KeyS','向後',ArrowDown],['KeyD','向右',ArrowRight]] as const)
        .map(([code,label,Icon],i)=><button key={code} aria-label={label} className={button+(i===0?' col-start-2':i===1?' col-start-1':'')}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId); keys.current.add(code);}}
          onLostPointerCapture={()=>keys.current.delete(code)}
          onContextMenu={e=>e.preventDefault()}><Icon size={18}/></button>)}
    </div>
    <div className="absolute bottom-3 right-3 max-w-[48%] rounded-xl bg-neutral-950/85 px-3 py-2 text-xs leading-relaxed">
      {hint || '拖曳環顧 · WASD 或方向鍵移動'}
      <p className="text-neutral-300">{layout.scale.confidence==='estimated'?'估算比例':'已校正'} · 視高 {Math.min(155,heightCm-10)} cm · {LIGHTING_PRESETS[lightingPreset].label}</p>
    </div>
    {capture && <div role="dialog" aria-label="室內視角" className="pointer-events-auto absolute inset-0 overflow-auto bg-neutral-950/95 p-4">
      <div className="mx-auto flex min-h-full max-w-4xl flex-col items-center justify-center gap-3 text-xs">
        <div className="relative">
          <img
            className="max-h-[48vh] max-w-full rounded-lg border border-neutral-800 object-contain"
            src={result && !showOriginal ? result : capture}
            alt={result && !showOriginal ? 'AI 寫實化示意圖' : '本機 3D 視角'}
          />
          {result && (
            <span className="absolute left-3 top-3 rounded-md bg-black/75 px-2 py-1 text-[11px] font-bold text-white backdrop-blur">
              {showOriginal ? '原始 3D 幾何視角' : 'AI 寫實化渲染'}
            </span>
          )}
        </div>
        <p className="text-center text-neutral-300">
          {result
            ? 'AI 示意圖可能微調細節，結構尺寸請以 3D 配置為準。可切換對照檢查幾何一致性。'
            : `目前為本機 3D 截圖（${LIGHTING_PRESETS[lightingPreset].label}）。選擇 AI 寫實化會將此視角與風格送往 Google，可能計費。`}
        </p>
        {!result && realScenes.length > 0 && (
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900/80 px-3 py-2 text-neutral-200">
            <input
              type="checkbox"
              checked={useRealScenes}
              onChange={(e) => setUseRealScenes(e.target.checked)}
              className="accent-indigo-500"
            />
            一併傳送已上傳的實景照（最多 2 張）作為材質與採光參考
          </label>
        )}
        {!hasAI() && <p className="text-neutral-400">需要 AI 時，請先到「AI 設定」填寫金鑰。</p>}
        {error && <p role="alert" className="text-amber-200">{error}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <a className={button} href={capture} download="roomwise-view.jpg"><Download className="mr-1 inline" size={14}/>下載 3D 原圖</a>
          {capturePoseJson && (
            <button type="button" className={button} onClick={downloadPoseJson} title="匯出 Nerfstudio / 3DGS 相容相機內外參 JSON">
              匯出相機位姿 JSON
            </button>
          )}
          {result ? (
            <>
              <button type="button" className={button} onClick={() => setShowOriginal(prev => !prev)}>
                <Columns2 className="mr-1 inline" size={14}/>{showOriginal ? '看 AI 寫實圖' : '對照 3D 原圖'}
              </button>
              <a className={button} href={result} download="roomwise-ai.png"><Download className="mr-1 inline" size={14}/>下載 AI 圖</a>
              {onSaveCapture && (
                <button
                  type="button"
                  disabled={savedToGallery}
                  onClick={() => {
                    onSaveCapture(result, DESIGN_STYLE_LABELS[style]);
                    setSavedToGallery(true);
                  }}
                  className="rounded-xl bg-emerald-600 px-3 py-2 font-bold text-white shadow-lg hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Save className="mr-1 inline" size={14}/>{savedToGallery ? '已存至設計版本' : '存為設計版本'}
                </button>
              )}
            </>
          ) : (
            <button className="rounded-xl bg-indigo-600 px-3 py-2 font-bold disabled:opacity-50" disabled={busy||!hasAI()} onClick={generate}>
              {busy ? '生成中…' : 'AI 寫實化'}
            </button>
          )}
          <button className={button} disabled={busy} onClick={()=>{paused.current=false; setCapture('');}}>返回漫遊</button>
        </div>
      </div>
    </div>}
  </div>;
}
