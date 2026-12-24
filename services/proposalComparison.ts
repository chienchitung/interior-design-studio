import type { DesignConfig, DesignVersionRecord, ProposalReferences } from '../types';

export interface ComparisonSource {
  kind: 'photo' | 'plan' | 'snapshot' | 'version';
  label: string;
  image: Blob | string;
}

export function proposalReferences(config: DesignConfig): ProposalReferences {
  return { photos: config.realScenes, plan: config.floorPlan, snapshot: config.reference3DSnapshot };
}

// Edits can branch from any version, not necessarily the last one in history.
// Older projects have no reference snapshot, so label current uploads explicitly.
export function comparisonSources(
  versions: DesignVersionRecord[],
  index: number,
  config: DesignConfig,
  selected: number | null,
): ComparisonSource[] {
  const version = versions[index];
  if (!version) return [];
  const refs = version.references ?? proposalReferences(config);
  const sources: ComparisonSource[] = [];
  const included = new Set([index]);
  function addVersion(i: number) {
    if (!versions[i] || included.has(i)) return;
    included.add(i);
    sources.push({ kind: 'version', label: `V${i + 1} · ${versions[i].title}`, image: versions[i].imageUrl });
  }
  if (selected !== null) addVersion(selected);
  if (version.source === 'magic_edit') {
    const parent = versions.findIndex((v) => v.id === refs.parentId);
    addVersion(parent < 0 ? index - 1 : parent);
  }
  const prefix = version.references ? '原始' : '目前';
  refs.photos.forEach((image, i) => {
    const number = refs.photos.length > 1 ? ' ' + (i + 1) : '';
    sources.push({ kind: 'photo', image, label: prefix + '照片' + number });
  });
  if (refs.plan) sources.push({ kind: 'plan', image: refs.plan, label: prefix + '平面圖' });
  if (refs.snapshot) sources.push({ kind: 'snapshot', image: refs.snapshot, label: '3D 原始視角' });
  for (let i = index - 1; i >= 0; i--) addVersion(i);
  for (let i = index + 1; i < versions.length; i++) addVersion(i);
  return sources;
}
