import type {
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
const PROJECT_INDEX_KEY = 'project-index';
const PROJECT_KEY_PREFIX = 'project:';
const SCHEMA_VERSION = 1;
const PORTABLE_SCHEMA = 'roomwise-project-v1';

export interface SavedProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  style: DesignStyle;
  roomCount: number;
  furnitureCount: number;
}

interface ProjectIndex {
  activeId: string;
  items: SavedProjectMeta[];
}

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
  projectId?: string;
  projectName?: string;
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
  projectId?: string;
  projectName?: string;
};

export interface PortableProjectBundle {
  schema: typeof PORTABLE_SCHEMA;
  exportedAt: number;
  name: string;
  style: DesignStyle;
  roomType: RoomType;
  prompt: string;
  roomDimensions: { length: string; width: string; height: string };
  lightingTime: 'morning' | 'afternoon' | 'evening';
  currentProjectBrief: ProjectBrief | null;
  floorPlanLayout: EmptySpaceLayout | null;
  roomFurniture: RoomFurniture;
  floorPlanFurnishings: EmptyRoomFurnishingKey[];
  floorPlanFurnitureTransforms: FloorPlanFurnitureTransforms;
  selectedFloorPlanRoomId: string | null;
  scenePrefs?: SceneMaterialPrefs;
  floorPlanImage?: { name: string; type: string; dataUrl: string } | null;
}

const makeProjectId = () => `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const countFurnitureItems = (
  roomFurniture?: RoomFurniture,
  fallbackItems?: EmptyRoomFurnishingKey[],
): number => {
  if (roomFurniture && Object.keys(roomFurniture).length > 0) {
    return Object.values(roomFurniture).reduce((sum, bucket) => sum + (bucket?.items?.length ?? 0), 0);
  }
  return fallbackItems?.length ?? 0;
};

const defaultProjectNameFromLayout = (layout: EmptySpaceLayout | null): string => {
  const raw = layout?.imageName?.replace(/\.[^.]+$/, '').trim();
  return raw || '方案 A · 我的住宅';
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

const hydrateSnapshot = (snapshot: ProjectSnapshot): RestoredProject => {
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
    projectId: snapshot.projectId,
    projectName: snapshot.projectName,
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

const ensureProjectIndex = async (): Promise<ProjectIndex> => {
  const existing = await runStoreRequest<ProjectIndex | undefined>('readonly', store => store.get(PROJECT_INDEX_KEY));
  if (existing && Array.isArray(existing.items) && existing.items.length > 0) {
    return existing;
  }
  const active = await runStoreRequest<ProjectSnapshot | undefined>('readonly', store => store.get(ACTIVE_PROJECT_KEY));
  if (active && active.schemaVersion === SCHEMA_VERSION) {
    const id = active.projectId ?? 'default-plan-a';
    const name = active.projectName ?? defaultProjectNameFromLayout(active.floorPlanLayout);
    const seeded: ProjectSnapshot = { ...active, projectId: id, projectName: name };
    const meta: SavedProjectMeta = {
      id,
      name,
      updatedAt: active.updatedAt || Date.now(),
      style: active.config.style,
      roomCount: active.floorPlanLayout?.rooms.length ?? 0,
      furnitureCount: countFurnitureItems(active.roomFurniture, active.floorPlanFurnishings),
    };
    const index: ProjectIndex = { activeId: id, items: [meta] };
    await runStoreRequest('readwrite', store => store.put(seeded, `${PROJECT_KEY_PREFIX}${id}`));
    await runStoreRequest('readwrite', store => store.put(index, PROJECT_INDEX_KEY));
    return index;
  }
  return { activeId: 'default-plan-a', items: [] };
};

export const listSavedProjects = async (): Promise<{ activeId: string; items: SavedProjectMeta[] }> => {
  const index = await ensureProjectIndex();
  return {
    activeId: index.activeId,
    items: [...index.items].sort((a, b) => b.updatedAt - a.updatedAt),
  };
};

export const saveProjectSnapshot = async (
  input: ProjectSnapshotInput,
  opts?: { projectId?: string; projectName?: string },
): Promise<number> => {
  const index = await ensureProjectIndex();
  const projectId = opts?.projectId || index.activeId || 'default-plan-a';
  const existingMeta = index.items.find((item) => item.id === projectId);
  const projectName = opts?.projectName?.trim() || existingMeta?.name || defaultProjectNameFromLayout(input.floorPlanLayout);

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
  const updatedAt = Date.now();
  const snapshot: ProjectSnapshot = {
    schemaVersion: SCHEMA_VERSION,
    projectId,
    projectName,
    updatedAt,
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

  const nextMeta: SavedProjectMeta = {
    id: projectId,
    name: projectName,
    updatedAt,
    style: input.config.style,
    roomCount: input.floorPlanLayout?.rooms.length ?? 0,
    furnitureCount: countFurnitureItems(input.roomFurniture, input.floorPlanFurnishings),
  };
  const nextItems = existingMeta
    ? index.items.map((item) => (item.id === projectId ? nextMeta : item))
    : [...index.items, nextMeta];
  const nextIndex: ProjectIndex = { activeId: projectId, items: nextItems };

  await runStoreRequest('readwrite', store => store.put(snapshot, ACTIVE_PROJECT_KEY));
  await runStoreRequest('readwrite', store => store.put(snapshot, `${PROJECT_KEY_PREFIX}${projectId}`));
  await runStoreRequest('readwrite', store => store.put(nextIndex, PROJECT_INDEX_KEY));
  return updatedAt;
};

export const loadProjectSnapshot = async (): Promise<RestoredProject | null> => {
  const index = await ensureProjectIndex();
  const active =
    (index.activeId
      ? await runStoreRequest<ProjectSnapshot | undefined>('readonly', store => store.get(`${PROJECT_KEY_PREFIX}${index.activeId}`))
      : undefined) ??
    (await runStoreRequest<ProjectSnapshot | undefined>('readonly', store => store.get(ACTIVE_PROJECT_KEY)));
  if (!active || active.schemaVersion !== SCHEMA_VERSION) return null;
  return hydrateSnapshot(active);
};

export const loadProjectById = async (projectId: string): Promise<RestoredProject | null> => {
  const snapshot = await runStoreRequest<ProjectSnapshot | undefined>('readonly', store =>
    store.get(`${PROJECT_KEY_PREFIX}${projectId}`),
  );
  if (!snapshot || snapshot.schemaVersion !== SCHEMA_VERSION) return null;
  const index = await ensureProjectIndex();
  await runStoreRequest('readwrite', store => store.put(snapshot, ACTIVE_PROJECT_KEY));
  await runStoreRequest('readwrite', store => store.put({ ...index, activeId: projectId }, PROJECT_INDEX_KEY));
  return hydrateSnapshot(snapshot);
};

export const duplicateSavedProject = async (
  sourceId?: string,
  customName?: string,
): Promise<{ meta: SavedProjectMeta; restored: RestoredProject } | null> => {
  const index = await ensureProjectIndex();
  const targetId = sourceId || index.activeId;
  const source =
    (await runStoreRequest<ProjectSnapshot | undefined>('readonly', store => store.get(`${PROJECT_KEY_PREFIX}${targetId}`))) ??
    (await runStoreRequest<ProjectSnapshot | undefined>('readonly', store => store.get(ACTIVE_PROJECT_KEY)));
  if (!source || source.schemaVersion !== SCHEMA_VERSION) return null;

  const nextId = makeProjectId();
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const suffix = letters[Math.min(index.items.length, letters.length - 1)] ?? `${index.items.length + 1}`;
  const baseName = (source.projectName || defaultProjectNameFromLayout(source.floorPlanLayout)).replace(/^方案\s*[A-Z0-9]+\s*·\s*/, '');
  const nextName = customName?.trim() || `方案 ${suffix} · ${baseName}`;
  const updatedAt = Date.now();
  const cloned: ProjectSnapshot = {
    ...source,
    projectId: nextId,
    projectName: nextName,
    updatedAt,
  };
  const meta: SavedProjectMeta = {
    id: nextId,
    name: nextName,
    updatedAt,
    style: cloned.config.style,
    roomCount: cloned.floorPlanLayout?.rooms.length ?? 0,
    furnitureCount: countFurnitureItems(cloned.roomFurniture, cloned.floorPlanFurnishings),
  };
  const nextIndex: ProjectIndex = {
    activeId: nextId,
    items: [...index.items, meta],
  };
  await runStoreRequest('readwrite', store => store.put(cloned, `${PROJECT_KEY_PREFIX}${nextId}`));
  await runStoreRequest('readwrite', store => store.put(cloned, ACTIVE_PROJECT_KEY));
  await runStoreRequest('readwrite', store => store.put(nextIndex, PROJECT_INDEX_KEY));
  return { meta, restored: hydrateSnapshot(cloned) };
};

export const renameSavedProject = async (projectId: string, newName: string): Promise<SavedProjectMeta[]> => {
  const clean = newName.trim();
  if (!clean) return (await listSavedProjects()).items;
  const index = await ensureProjectIndex();
  const snapshot = await runStoreRequest<ProjectSnapshot | undefined>('readonly', store =>
    store.get(`${PROJECT_KEY_PREFIX}${projectId}`),
  );
  if (snapshot) {
    const updated = { ...snapshot, projectName: clean };
    await runStoreRequest('readwrite', store => store.put(updated, `${PROJECT_KEY_PREFIX}${projectId}`));
    if (index.activeId === projectId) {
      await runStoreRequest('readwrite', store => store.put(updated, ACTIVE_PROJECT_KEY));
    }
  }
  const nextItems = index.items.map((item) => (item.id === projectId ? { ...item, name: clean } : item));
  await runStoreRequest('readwrite', store => store.put({ ...index, items: nextItems }, PROJECT_INDEX_KEY));
  return [...nextItems].sort((a, b) => b.updatedAt - a.updatedAt);
};

export const deleteSavedProject = async (
  projectId: string,
): Promise<{ activeId: string; items: SavedProjectMeta[]; switchedProject: RestoredProject | null }> => {
  const index = await ensureProjectIndex();
  if (index.items.length <= 1) {
    return { activeId: index.activeId, items: index.items, switchedProject: null };
  }
  const nextItems = index.items.filter((item) => item.id !== projectId);
  const nextActiveId = index.activeId === projectId ? nextItems[0].id : index.activeId;
  await runStoreRequest('readwrite', store => store.delete(`${PROJECT_KEY_PREFIX}${projectId}`));
  await runStoreRequest('readwrite', store => store.put({ activeId: nextActiveId, items: nextItems }, PROJECT_INDEX_KEY));
  let switchedProject: RestoredProject | null = null;
  if (index.activeId === projectId) {
    switchedProject = await loadProjectById(nextActiveId);
  }
  return {
    activeId: nextActiveId,
    items: [...nextItems].sort((a, b) => b.updatedAt - a.updatedAt),
    switchedProject,
  };
};

export const clearProjectSnapshot = async (): Promise<void> => {
  await runStoreRequest('readwrite', store => store.delete(ACTIVE_PROJECT_KEY));
};

// ---------------------------------------------------------------------------
// Portable `.roomwise.json` Project Export & Import (zero cloud/AI dependency)
// ---------------------------------------------------------------------------

const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('讀取圖檔失敗'));
    reader.readAsDataURL(file);
  });

const dataUrlToFile = (dataUrl: string, name: string, fallbackType = 'image/png'): File | null => {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1] || fallbackType;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name, { type: mime });
};

export const exportProjectToJson = async (
  input: ProjectSnapshotInput,
  projectName?: string,
): Promise<string> => {
  let floorPlanImage: PortableProjectBundle['floorPlanImage'] = null;
  if (input.config.floorPlan && input.config.floorPlan.size <= 8 * 1024 * 1024 && typeof FileReader !== 'undefined') {
    try {
      const dataUrl = await fileToDataUrl(input.config.floorPlan);
      floorPlanImage = {
        name: input.config.floorPlan.name,
        type: input.config.floorPlan.type || 'image/png',
        dataUrl,
      };
    } catch {
      floorPlanImage = null;
    }
  }
  const bundle: PortableProjectBundle = {
    schema: PORTABLE_SCHEMA,
    exportedAt: Date.now(),
    name: projectName?.trim() || defaultProjectNameFromLayout(input.floorPlanLayout),
    style: input.config.style,
    roomType: input.config.roomType,
    prompt: input.config.prompt,
    roomDimensions: input.roomDimensions,
    lightingTime: input.lightingTime,
    currentProjectBrief: input.currentProjectBrief,
    floorPlanLayout: input.floorPlanLayout,
    roomFurniture: input.roomFurniture ?? {},
    floorPlanFurnishings: input.floorPlanFurnishings,
    floorPlanFurnitureTransforms: input.floorPlanFurnitureTransforms,
    selectedFloorPlanRoomId: input.selectedFloorPlanRoomId,
    scenePrefs: input.scenePrefs,
    floorPlanImage,
  };
  return JSON.stringify(bundle, null, 2);
};

export const parseImportedProjectJson = (
  rawText: string,
): { name: string; project: RestoredProject } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('專案檔案格式不正確，請確認選擇的是 .roomwise.json 檔案。');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('專案檔案內容無效。');
  }
  const b = parsed as Partial<PortableProjectBundle>;
  if (b.schema !== PORTABLE_SCHEMA || !b.floorPlanLayout || !Array.isArray(b.floorPlanLayout.walls)) {
    throw new Error('這不是有效的 RoomWise 專案備份檔，請重新確認檔案。');
  }

  const floorPlanFile =
    b.floorPlanImage?.dataUrl && typeof atob === 'function'
      ? dataUrlToFile(b.floorPlanImage.dataUrl, b.floorPlanImage.name || 'floor-plan.png', b.floorPlanImage.type)
      : null;

  const projectId = makeProjectId();
  const name = (typeof b.name === 'string' && b.name.trim()) || defaultProjectNameFromLayout(b.floorPlanLayout);
  const project: RestoredProject = {
    projectId,
    projectName: name,
    config: {
      style: b.style ?? ('Scandinavian' as DesignStyle),
      roomType: b.roomType ?? ('Living Room' as RoomType),
      prompt: typeof b.prompt === 'string' ? b.prompt : '',
      floorPlan: floorPlanFile,
      realScenes: [],
    },
    versionRecords: [],
    history: [],
    historyIndex: -1,
    currentProjectBrief: b.currentProjectBrief ?? null,
    roomDimensions: {
      length: b.roomDimensions?.length ?? '600',
      width: b.roomDimensions?.width ?? '450',
      height: b.roomDimensions?.height ?? '280',
    },
    lightingTime: b.lightingTime ?? 'morning',
    floorPlanLayout: b.floorPlanLayout,
    roomFurniture: b.roomFurniture ?? {},
    floorPlanFurnishings: Array.isArray(b.floorPlanFurnishings) ? b.floorPlanFurnishings : [],
    floorPlanFurnitureTransforms: b.floorPlanFurnitureTransforms ?? {},
    selectedFloorPlanRoomId: b.selectedFloorPlanRoomId ?? b.floorPlanLayout.rooms[0]?.id ?? null,
    customGlbs: [],
    scenePrefs: b.scenePrefs,
  };
  return { name, project };
};
