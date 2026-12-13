import { traceRooms } from '../services/planRooms';
import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, LogOut } from 'lucide-react';
import { createWalkSpace, type Pose } from '../services/walkSpace';
import type { buildFloorPlanModel } from '../services/floorPlanModel';
import { hasAI, renderWalkView } from '../services/geminiService';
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
  exit: () => void;
};

export function Walkthrough({rig, model, layout, heightCm, style, exit}: Props) {
  const marker = useRef<SVGGElement>(null);
  const keys = useRef(new Set<string>());
  const jump = useRef<(x:number,z:number) => void>(() => {});
  const [hint,setHint] = useState('');
  const [capture,setCapture] = useState('');
  const [result,setResult] = useState('');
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
      if (!group.userData.furnishingKey || group.userData.furnishingKey === 'area_rug') return [];
      group.updateMatrixWorld(true);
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
    if (!pose) setHint('找不到可站立的位置，請點小地圖空白處或校正比例。');
    const draw = () => {
      if (!pose) return;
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
    setResult(''); setError('');
  };
  const generate = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { setResult(await renderWalkView(capture, DESIGN_STYLE_LABELS[style])); }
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
      <p className="text-neutral-300">{layout.scale.confidence==='estimated'?'估算比例':'已校正'} · 視高 {Math.min(155,heightCm-10)} cm</p>
    </div>
    {capture && <div role="dialog" aria-label="室內視角" className="pointer-events-auto absolute inset-0 overflow-auto bg-neutral-950/95 p-4">
      <div className="mx-auto flex min-h-full max-w-4xl flex-col items-center justify-center gap-3 text-xs">
        <img className="max-h-[45vh] max-w-full rounded-lg object-contain" src={result||capture} alt={result?'AI 示意圖':'本機視角'}/>
        <p>{result?'AI 示意圖可能改變尺寸與物件，請以 3D 配置為準。':'目前為本機截圖。選擇 AI 寫實化會將此視角與風格送往 Google，可能計費。'}</p>
        {!hasAI() && <p>需要 AI 時，請先到「AI 設定」填寫金鑰。</p>}
        {error && <p role="alert" className="text-amber-200">{error}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          <a className={button} href={capture} download="roomwise-view.jpg">下載原圖</a>
          {result ? <a className={button} href={result} download="roomwise-ai.png">下載 AI 圖</a> :
            <button className="rounded-xl bg-indigo-600 px-3 py-2 font-bold disabled:opacity-50" disabled={busy||!hasAI()} onClick={generate}>{busy?'生成中…':'AI 寫實化'}</button>}
          <button className={button} disabled={busy} onClick={()=>{paused.current=false; setCapture('');}}>返回漫遊</button>
        </div>
      </div>
    </div>}
  </div>;
}
