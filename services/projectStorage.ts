import {
  RoomFurniture,
  DesignConfig,
  DesignStyle,
  DesignVersionRecord,
  EmptyRoomFurnishingKey,
  FloorPlanFurnitureTransforms,
  EmptySpaceLayout,
  ProjectBrief,
  RoomType,
} from '../types';
import type { PersistedCustomGlb } from './customGlbLoader';
import type { SceneMaterialPrefs } from './pbrMaterials';

const DATABASE_NAME = 'roomwise-projects';
const STORE_NAME = 'snapshots';
const ACTIVE_PROJECT_KEY = 'active-project';
const SCHEMA_VERSION = 1;

type StoredFile = {
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
};

type StoredVersion = {
  record: Omit<DesignVersionRecord, 'imageUrl'>;
  image: Blob;
};

type StoredCustomGlb = {
  id: string;
  name: string;
  file: StoredFile;
  xCm: number;
  zCm: number;
  rotationDeg: number;
  scale: number;
};

export type ProjectSnapshot = {
  schemaVersion: 1;
  updatedAt: number;
  config: {
    style: DesignStyle;
    roomType: RoomType;
    prompt: string;
    floorPlan: StoredFile | null;
    realScenes: StoredFile[];
  };
  versions: StoredVersion[];
  historyIndex: number;
  currentProjectBrief: ProjectBrief | null;
  roomDimensions: { length: string; width: string; height: string };
  lightingTime: 'morning' | 'afternoon' | 'evening';
  floorPlanLayout: EmptySpaceLayout | null;
  roomFurniture?: RoomFurniture;
  floorPlanFurnishings: EmptyRoomFurnishingKey[];
  floorPlanFurnitureTransforms?: FloorPlanFurnitureTransforms;
  selectedFloorPlanRoomId: string | null;
  customGlbs?: StoredCustomGlb[];
  scenePrefs?: SceneMaterialPrefs;
};

export type ProjectSnapshotInput = {
  config: DesignConfig;
  versionRecords: DesignVersionRecord[];
  historyIndex: number;
  currentProjectBrief: ProjectBrief | null;
  roomDimensions: { length: string; width: string; height: string };
  lightingTime: 'morning' | 'afternoon' | 'evening';
  floorPlanLayout: EmptySpaceLayout | null;
  roomFurniture?: RoomFurniture;
  floorPlanFurnishings: EmptyRoomFurnishingKey[];
  floorPlanFurnitureTransforms: FloorPlanFurnitureTransforms;
  selectedFloorPlanRoomId: string | null;
  customGlbs?: PersistedCustomGlb[];
  scenePrefs?: SceneMaterialPrefs;
};

export type RestoredProject = Omit<ProjectSnapshotInput, 'versionRecords'> & {
  versionRecords: DesignVersionRecord[];
  history: string[];
  customGlbs: PersistedCustomGlb[];
};

const openDatabase = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
  const request = indexedDB.open(DATABASE_NAME, 1);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(STORE_NAME)) {
      request.result.createObjectStore(STORE_NAME);
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('無法開啟本機專案資料庫。'));
});

const runStoreRequest = async <T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const database = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    let result: T;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error ?? new Error('本機專案儲存失敗。'));
    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error('本機專案儲存失敗。'));
    };
  });
};

const storeFile = (file: File): StoredFile => ({
  blob: file,
  name: file.name,
  type: file.type,
  lastModified: file.lastModified,
});

const restoreFile = (stored: StoredFile): File => new File([stored.blob], stored.name, {
  type: stored.type,
  lastModified: stored.lastModified,
});

const imageSourceToBlob = async (source: string): Promise<Blob> => {
  const response = await fetch(source);
  if (!response.ok) throw new Error('無法保存設計圖片。');
  return response.blob();
};

export const saveProjectSnapshot = async (input: ProjectSnapshotInput): Promise<number> => {
  const versions = await Promise.all(input.versionRecords.map(async record => {
    const { imageUrl, ...metadata } = record;
    return { record: metadata, image: await imageSourceToBlob(imageUrl) };
  }));
  const customGlbs: StoredCustomGlb[] = (input.customGlbs ?? []).map(glb => ({
    id: glb.id,
    name: glb.name,
    file: storeFile(glb.file),
    xCm: glb.xCm,
    zCm: glb.zCm,
    rotationDeg: glb.rotationDeg,
    scale: glb.scale,
  }));
  const snapshot: ProjectSnapshot = {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: Date.now(),
    config: {
      style: input.config.style,
      roomType: input.config.roomType,
      prompt: input.config.prompt,
      floorPlan: input.config.floorPlan ? storeFile(input.config.floorPlan) : null,
      realScenes: input.config.realScenes.map(storeFile),
    },
    versions,
    historyIndex: input.historyIndex,
    currentProjectBrief: input.currentProjectBrief,
    roomDimensions: input.roomDimensions,
    lightingTime: input.lightingTime,
    floorPlanLayout: input.floorPlanLayout,
    roomFurniture: input.roomFurniture,
    floorPlanFurnishings: input.floorPlanFurnishings,
    floorPlanFurnitureTransforms: input.floorPlanFurnitureTransforms,
    selectedFloorPlanRoomId: input.selectedFloorPlanRoomId,
    customGlbs,
    scenePrefs: input.scenePrefs,
  };
  await runStoreRequest('readwrite', store => store.put(snapshot, ACTIVE_PROJECT_KEY));
  return snapshot.updatedAt;
};

export const loadProjectSnapshot = async (): Promise<RestoredProject | null> => {
  const snapshot = await runStoreRequest<ProjectSnapshot | undefined>('readonly', store => store.get(ACTIVE_PROJECT_KEY));
  if (!snapshot || snapshot.schemaVersion !== SCHEMA_VERSION) return null;

  const history: string[] = [];
  const versionRecords = snapshot.versions.map(version => {
    const imageUrl = URL.createObjectURL(version.image);
    history.push(imageUrl);
    return { ...version.record, imageUrl };
  });

  const customGlbs: PersistedCustomGlb[] = (snapshot.customGlbs ?? []).map(stored => ({
    id: stored.id,
    name: stored.name,
    file: restoreFile(stored.file),
    xCm: stored.xCm,
    zCm: stored.zCm,
    rotationDeg: stored.rotationDeg,
    scale: stored.scale,
  }));

  return {
    config: {
      style: snapshot.config.style,
      roomType: snapshot.config.roomType,
      prompt: snapshot.config.prompt,
      floorPlan: snapshot.config.floorPlan ? restoreFile(snapshot.config.floorPlan) : null,
      realScenes: snapshot.config.realScenes.map(restoreFile),
    },
    versionRecords,
    history,
    historyIndex: Math.min(snapshot.historyIndex, history.length - 1),
    currentProjectBrief: snapshot.currentProjectBrief,
    roomDimensions: snapshot.roomDimensions,
    lightingTime: snapshot.lightingTime,
    floorPlanLayout: snapshot.floorPlanLayout,
    roomFurniture: snapshot.roomFurniture,
    floorPlanFurnishings: snapshot.floorPlanFurnishings,
    floorPlanFurnitureTransforms: snapshot.floorPlanFurnitureTransforms ?? {},
    selectedFloorPlanRoomId: snapshot.selectedFloorPlanRoomId ?? null,
    customGlbs,
    scenePrefs: snapshot.scenePrefs,
  };
};

export const clearProjectSnapshot = async (): Promise<void> => {
  await runStoreRequest('readwrite', store => store.delete(ACTIVE_PROJECT_KEY));
};
