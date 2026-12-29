import { searchTargetLabels, targetTypes, nearbyDescription, nearbyLabel } from './simulation-actions.js?v=nearby-20';

const STYLE_ELEMENT_ID = 'valerian-mission-coordination-css';
const LAST_THINKING_KEY = 'prometheus.valerian.last-thinking';
const MAX_INITIAL_MESSAGE = 2000;

export const WORKFLOW_STAGES = Object.freeze([
  {
    id: 'opening',
    label: 'Opening',
    description: 'Select a saved room and state what the robot should do.',
  },
  {
    id: 'alignment',
    label: 'Alignment',
    description: 'Clarify open details, resolve conflicts, or adapt unsupported requests.',
  },
  {
    id: 'planning',
    label: 'Planning',
    description: 'Inspect choices, defaults, baseline comparison, and save the plan.',
  },
  {
    id: 'execution',
    label: 'Execution',
    description: 'Run the saved mission in the simulation tab and observe robot actions.',
  },
  {
    id: 'reflection',
    label: 'Reflection',
    description: 'Review simulation outcomes and revise the mission when needed.',
  },
]);

export const CAPABILITIES_GUIDE = Object.freeze({
  title: 'What can the robot do? Capabilities, limitations & examples',
  intro: 'Use plain language to define one indoor inspection mission. You can also ask “What can you do?” directly in the chat without losing your draft.',
  capabilities: [
    {
      heading: 'Targets you can inspect (combine any in one mission)',
      items: [
        `Recognisable objects: ${Object.values(searchTargetLabels).join(', ')}.`,
        'Coverage: stop after the first match of any requested type, or find all reachable matches.',
        'Evidence: take simulated photos or record written observations without photos.',
      ],
    },
    {
      heading: 'Surroundings reports around findings',
      items: [
        'Ask what is around each finding within 1–16 tiles (2 tiles by default, 1 tile for adjacent).',
        'Check specifically for named object types or walls; unseen areas are reported as unknown.',
      ],
    },
    {
      heading: 'Doors, obstacles, smoke & search style',
      items: [
        'Doors: avoid closed doors or try opening unlocked doors; skip locked doors or allow door tools (carry from start or fetch from entry).',
        'Obstacles: the robot maps as it moves and can try pushing/relocating chairs, tables, bins, and cabinets.',
        'Smoke: stop in place while keeping collected evidence, or continue searching with 1-tile sight.',
        'Style & movement: set speed, thoroughness, carefulness (low, balanced, high), step limit (1–512 including return), and short local movement rules (e.g. follow the left wall).',
      ],
    },
    {
      heading: 'Local planner vs. AI pilot',
      items: [
        'The local planner uses structured settings. Use the same seed to reproduce a route for a given mission.',
        'The AI pilot chooses between available actions and can follow movement instructions such as “follow the left wall”. The controller handles forced actions and enforces hard constraints. AI choices can vary between runs.',
      ],
    },
  ],
  limitations: [
    'Simulation only — "fire" means a printed fire picture on a tile. There is no live flame/heat detection or firefighting.',
    'Cannot identify or rescue people, carry objects out of the room, fly, climb furniture, open windows, or leave the room.',
    'One coverage rule, one evidence mode, and one surroundings radius apply across the whole mission (cannot mix per target type).',
    'Every completed run returns to the starting tile; cannot finish at another spot or return specifically because of smoke (only stop in place or continue).',
    'Cannot edit the saved room layout, reveal hidden room contents beforehand, or guarantee a route past locked or immovable blockages.',
  ],
  examples: [
    {
      label: 'Multi-target + safety rules',
      badge: 'Complete',
      prompt: 'Photograph all exit signs and first aid kits. Avoid closed doors. Stop if smoke appears.',
    },
    {
      label: 'Surroundings check',
      badge: 'Surroundings',
      prompt: 'Find all fire pictures. Report what’s around each one and check for windows within 2 tiles.',
    },
    {
      label: 'Short prompt (triggers guided alignment)',
      badge: 'Clarify',
      prompt: 'Find the fire picture',
    },
    {
      label: 'Search style + movement rule + step budget',
      badge: 'Movement',
      prompt: 'Observe the first fire extinguisher. Use high thoroughness, follow the left wall, and stop after 80 steps.',
    },
    {
      label: 'Unsupported request (shows limitation handling)',
      badge: 'Limitation',
      prompt: 'Find every bin and carry them outside.',
    },
  ],
});

export const SOURCE_META = Object.freeze({
  prompt: { label: 'Initial prompt', category: 'explicit', tone: 'explicit' },
  answer: { label: 'Follow-up answer', category: 'explicit', tone: 'followup' },
  correction: { label: 'Correction', category: 'explicit', tone: 'correction' },
  implied: { label: 'Implied', category: 'explicit', tone: 'implied' },
  saved: { label: 'Saved mission', category: 'explicit', tone: 'saved' },
  default: { label: 'Default', category: 'default', tone: 'default' },
  conflict: { label: 'Conflict', category: 'issue', tone: 'issue' },
  open: { label: 'Open', category: 'issue', tone: 'issue' },
});

export const FIELD_LABELS = Object.freeze({
  objective: 'Objective',
  target: 'Target',
  searchGoal: 'Search goal',
  evidence: 'Evidence',
  nearbyRadius: 'Surroundings radius',
  nearbyTypes: 'Check nearby for',
  doors: 'Door policy',
  avoidClosedDoors: 'Avoid closed doors',
  skipLockedDoors: 'Skip locked doors',
  startWithDoorTools: 'Door tools',
  stopOnSmoke: 'If smoke appears',
  speed: 'Speed',
  thoroughness: 'Thoroughness',
  carefulness: 'Carefulness',
  stepLimit: 'Step limit',
  instructions: 'Movement instructions',
  finish: 'After search',
  unsupportedAction: 'Unsupported request',
});

export function ensureCoordinationStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const link = document.createElement('link');
  link.id = STYLE_ELEMENT_ID;
  link.rel = 'stylesheet';
  link.href = new URL('./mission-coordination.css?v=nearby-20', import.meta.url).href;
  document.head.append(link);
}

export function formatTargetList(value) {
  if (!value) return 'Not specified';
  const items = Array.isArray(value) ? value : String(value).split(',').map(v => v.trim()).filter(Boolean);
  if (!items.length) return 'Not specified';
  return items.map(target => (
    target === 'printed_fire_indicator'
      ? 'Printed fire indicator'
      : (searchTargetLabels[target] ?? nearbyLabel(target) ?? target)
  )).join(', ');
}

export function formatFieldValue(field, value, context = {}) {
  if (value === null || value === undefined || value === '') return 'None';
  const text = String(value);
  if (text === 'conflict') return 'Conflicting instructions';
  if (text === 'ambiguous') return 'Needs clarification';
  switch (field) {
    case 'target':
    case 'nearbyTypes':
      return formatTargetList(value);
    case 'searchGoal':
      return text === 'first' ? 'First finding' : text === 'all' ? 'All reachable findings' : text;
    case 'evidence':
      return text === 'photo' ? 'Simulated photo' : text === 'observation' ? 'Observation only' : text;
    case 'doors':
      return text === 'avoid_closed' ? 'Avoid closed doors'
        : text === 'open_unlocked' ? 'Try opening unlocked doors' : text;
    case 'avoidClosedDoors':
      return text === 'true' ? 'Yes — leave closed doors shut' : text === 'false' ? 'No — try opening unlocked doors' : text;
    case 'skipLockedDoors':
      return text === 'true' ? 'Yes — skip locked doors' : text === 'false' ? 'No — allow door tools if needed' : text;
    case 'startWithDoorTools': {
      if (text === 'true') return 'Carry from start';
      if (text === 'false') {
        const blockedByDoors = context.skipLockedDoors === true || context.avoidClosedDoors === true;
        return blockedByDoors ? 'Leave at entry (door policy)' : 'Fetch from entry if needed';
      }
      return text;
    }
    case 'stopOnSmoke':
      return text === 'true' ? 'Stop in place and keep existing evidence'
        : text === 'false' ? 'Continue with one tile of visibility' : text;
    case 'nearbyRadius':
      return `Within ${text} ${text === '1' ? 'tile' : 'tiles'} of each finding`;
    case 'stepLimit':
      return `${text} autonomous ${text === '1' ? 'step' : 'steps'} (including return)`;
    case 'speed':
    case 'thoroughness':
    case 'carefulness':
      return text.charAt(0).toUpperCase() + text.slice(1);
    default:
      return text;
  }
}

/**
 * Normalizes a first-turn Java baseline payload (`SavedMissionDetails.Input`) into the
 * persisted contract `{ initialMessage, intent, simulationOptions }`.
 * Returns `null` when unavailable, unsupported, or mismatched to the selected room.
 */
export function normalizeBaselinePayload(baselineInput, initialMessage, room = null) {
  if (!baselineInput || typeof baselineInput !== 'object') return null;
  const intent = baselineInput.intent;
  const simulationOptions = baselineInput.simulationOptions;
  const message = String(initialMessage ?? baselineInput.initialMessage ?? '').trim().slice(0, MAX_INITIAL_MESSAGE);
  if (!message || !intent || !simulationOptions) return null;
  if (room && (intent.roomId !== room.id || Number(intent.roomRevision) !== Number(room.revision))) {
    return null;
  }
  return {
    initialMessage: message,
    intent: structuredClone(intent),
    simulationOptions: structuredClone(simulationOptions),
  };
}

export function baselineMatchesRoom(baseline, room) {
  if (!baseline?.intent || !baseline?.simulationOptions || !room) return false;
  return baseline.intent.roomId === room.id && Number(baseline.intent.roomRevision) === Number(room.revision);
}

/**
 * Checks if localStorage holds a finished simulation run for this mission agentId.
 */
export function hasCompletedSimulationRun(agentId, storage = typeof localStorage !== 'undefined' ? localStorage : null, revision = null) {
  if (!agentId || !storage) return false;
  try {
    const raw = storage.getItem(LAST_THINKING_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw);
    return saved?.mission === agentId && saved?.state?.finished === true
      && (revision == null || saved.state.revision === revision);
  } catch {
    return false;
  }
}

/**
 * Derives the 5-stage coordination workflow state:
 * Opening -> Alignment -> Planning -> Execution -> Reflection.
 */
export function deriveWorkflowState({
  chatOpen = false,
  hasSavedMission = false,
  turnCount = 0,
  feedbackStatus = null,
  hasReview = false,
  hasDraft = false,
  simulationLaunched = false,
  hasCompletedRun = false,
  revisingFromReflection = false,
  legacyExecutionPhase = null,
} = {}) {
  let active = 'opening';
  let detail = WORKFLOW_STAGES[0].description;

  const executionDone = hasCompletedRun || legacyExecutionPhase === 'completion_handoff' || legacyExecutionPhase === 'closed';
  const executionActive = simulationLaunched || ['awaiting_acceptance', 'coordination', 'escalation'].includes(legacyExecutionPhase);

  if (chatOpen) {
    if (hasReview) {
      active = 'planning';
      detail = revisingFromReflection
        ? 'Reviewing revised mission plan after reflection before saving.'
        : 'Review explicit choices, defaults, baseline comparison, and save the mission.';
    } else if (feedbackStatus === 'clarify' || feedbackStatus === 'unsupported' || turnCount > 0 || hasDraft) {
      active = 'alignment';
      detail = feedbackStatus === 'unsupported'
        ? 'Adjusting an unsupported part of the request with simulator capabilities.'
        : revisingFromReflection
          ? 'Revising mission parameters based on simulation reflection.'
          : 'Clarifying open mission details and resolving any ambiguities.';
    } else {
      active = 'opening';
      detail = 'Select a saved room and describe what the robot should do.';
    }
  } else if (hasSavedMission) {
    if (executionDone) {
      active = 'reflection';
      detail = 'Simulation finished — review results and click Edit mission to refine if needed.';
    } else if (executionActive) {
      active = 'execution';
      detail = 'Simulation opened — observe robot navigation, decisions, and outcomes.';
    } else {
      active = 'execution';
      detail = 'Mission plan saved. Launch Run simulation to execute in the room simulator.';
    }
  } else {
    active = 'opening';
    detail = WORKFLOW_STAGES[0].description;
  }

  const activeIndex = WORKFLOW_STAGES.findIndex(stage => stage.id === active);
  const stages = WORKFLOW_STAGES.map((stage, index) => {
    let status = 'upcoming';
    if (index < activeIndex) status = 'completed';
    else if (index === activeIndex) status = 'active';
    else if (revisingFromReflection && (stage.id === 'execution' || stage.id === 'reflection')) {
      status = 'visited';
    }
    return { ...stage, status };
  });

  return {
    active,
    activeLabel: WORKFLOW_STAGES[activeIndex]?.label ?? 'Opening',
    detail,
    revisingFromReflection,
    stages,
  };
}

function effectiveSpecValues(spec) {
  if (!spec?.intent || !spec?.simulationOptions) return null;
  const { intent, simulationOptions: opts } = spec;
  const targets = targetTypes(intent);
  const hard = intent.hardConstraints ?? {};
  const prefs = intent.preferences ?? {};
  return {
    target: targets.join(','),
    searchGoal: opts.searchGoal ?? 'first',
    evidence: opts.evidence ?? 'photo',
    nearbyRadius: intent.nearbyRadius != null ? String(intent.nearbyRadius) : null,
    nearbyTypes: intent.nearbyTypes?.length ? intent.nearbyTypes.join(',') : null,
    avoidClosedDoors: String(hard.avoidClosedDoors ?? (opts.doors === 'avoid_closed')),
    skipLockedDoors: String(hard.skipLockedDoors ?? false),
    startWithDoorTools: String(opts.startWithDoorTools === true),
    stopOnSmoke: String(hard.stopOnSmoke === true),
    speed: prefs.speed ?? 'high',
    thoroughness: prefs.thoroughness ?? 'balanced',
    carefulness: prefs.carefulness ?? 'balanced',
    stepLimit: String(opts.stepLimit ?? 512),
    instructions: intent.instructions?.trim() || null,
  };
}

const COMPARISON_FIELDS = [
  { key: 'target', label: 'Targets' },
  { key: 'searchGoal', label: 'Search goal' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'nearbyRadius', label: 'Surroundings radius' },
  { key: 'nearbyTypes', label: 'Nearby types' },
  { key: 'avoidClosedDoors', label: 'Closed doors' },
  { key: 'skipLockedDoors', label: 'Locked doors' },
  { key: 'startWithDoorTools', label: 'Door tools' },
  { key: 'stopOnSmoke', label: 'Smoke response' },
  { key: 'speed', label: 'Speed' },
  { key: 'thoroughness', label: 'Thoroughness' },
  { key: 'carefulness', label: 'Carefulness' },
  { key: 'stepLimit', label: 'Step limit' },
  { key: 'instructions', label: 'Movement instructions' },
];

/**
 * Compares the single-prompt baseline specification against the guided mission specification.
 */
export function compareBaselineAndGuided(baseline, guided, baselineNote = null) {
  const baselineValues = effectiveSpecValues(baseline);
  const guidedValues = effectiveSpecValues(guided);
  if (!baselineValues || !guidedValues) {
    return {
      available: false,
      initialMessage: baseline?.initialMessage ?? null,
      note: baselineNote || 'No single-prompt baseline was captured for this mission (the initial request was unsupported, unavailable, or predates baseline tracking).',
      differenceCount: 0,
      identical: false,
      rows: [],
    };
  }

  const baseCtx = {
    avoidClosedDoors: baseline.intent?.hardConstraints?.avoidClosedDoors === true,
    skipLockedDoors: baseline.intent?.hardConstraints?.skipLockedDoors === true,
  };
  const guidedCtx = {
    avoidClosedDoors: guided.intent?.hardConstraints?.avoidClosedDoors === true,
    skipLockedDoors: guided.intent?.hardConstraints?.skipLockedDoors === true,
  };

  const rows = [];
  for (const { key, label } of COMPARISON_FIELDS) {
    const bRaw = baselineValues[key];
    const gRaw = guidedValues[key];
    if (bRaw === null && gRaw === null) continue;
    const changed = bRaw !== gRaw;
    rows.push({
      field: key,
      label,
      baselineRaw: bRaw,
      guidedRaw: gRaw,
      baselineText: bRaw === null ? 'Not requested' : formatFieldValue(key, bRaw, baseCtx),
      guidedText: gRaw === null ? 'Not requested' : formatFieldValue(key, gRaw, guidedCtx),
      changed,
    });
  }

  const differenceCount = rows.filter(row => row.changed).length;
  return {
    available: true,
    initialMessage: baseline.initialMessage,
    note: baselineNote || null,
    differenceCount,
    identical: differenceCount === 0,
    rows,
  };
}

/**
 * Builds the transparent mission review model from backend `choices` (when provided)
 * or derives a faithful fallback from `draft`, `history`, and `reviewed`.
 */
export function buildTransparentReview(reviewed, {
  choices = [],
  draft = {},
  history = [],
  baseline = null,
  baselineNote = null,
} = {}) {
  const effective = effectiveSpecValues(reviewed) ?? {};
  const ctx = {
    avoidClosedDoors: reviewed?.intent?.hardConstraints?.avoidClosedDoors === true,
    skipLockedDoors: reviewed?.intent?.hardConstraints?.skipLockedDoors === true,
  };

  const normalizedChoices = Array.isArray(choices)
    ? choices.filter(item => item && typeof item.field === 'string')
    : [];

  const explicitChoices = [];
  const defaults = [];
  const issues = [];
  const seenFields = new Set();

  if (normalizedChoices.length) {
    for (const item of normalizedChoices) {
      if (item.field === 'objective' || item.field === 'questionsAsked') continue;
      seenFields.add(item.field);
      const source = SOURCE_META[item.source] ? item.source : 'default';
      const meta = SOURCE_META[source];
      const entry = {
        field: item.field,
        label: FIELD_LABELS[item.field] ?? item.field,
        rawValue: item.value,
        displayValue: formatFieldValue(item.field, item.value, ctx),
        source,
        sourceLabel: meta.label,
        tone: meta.tone,
        question: item.question || null,
        message: item.message || null,
        previous: item.previous != null ? formatFieldValue(item.field, item.previous, ctx) : null,
      };
      if (meta.category === 'default') defaults.push(entry);
      else if (meta.category === 'issue') issues.push(entry);
      else explicitChoices.push(entry);
    }
  } else {
    const fallbackFields = [
      'target', 'searchGoal', 'evidence', 'nearbyRadius', 'nearbyTypes',
      'avoidClosedDoors', 'skipLockedDoors', 'startWithDoorTools', 'stopOnSmoke',
      'speed', 'thoroughness', 'carefulness', 'stepLimit', 'instructions',
    ];
    for (const field of fallbackFields) {
      const value = effective[field];
      if (value === null || value === undefined) continue;
      const inDraft = Object.hasOwn(draft, field)
        || (field === 'avoidClosedDoors' && Object.hasOwn(draft, 'doors'));
      const source = reviewed.configuredRevision!=null ? 'saved' : inDraft ? 'prompt' : 'default';
      const meta = SOURCE_META[source];
      const entry = {
        field,
        label: FIELD_LABELS[field] ?? field,
        rawValue: value,
        displayValue: formatFieldValue(field, value, ctx),
        source,
        sourceLabel: meta.label,
        tone: meta.tone,
        question: null,
        message: null,
        previous: null,
      };
      if (meta.category === 'explicit') explicitChoices.push(entry);
      else defaults.push(entry);
      seenFields.add(field);
    }
  }

  // Build follow-up Q&A list from choices and/or conversation history.
  const followUps = [];
  const followUpByKey = new Map();

  for (const item of normalizedChoices) {
    if ((item.source === 'answer' || item.source === 'correction') && (item.question || item.message)) {
      const key = `${item.question ?? ''}||${item.message ?? ''}`;
      if (!followUpByKey.has(key)) {
        const entry = {
          question: item.question || 'Follow-up update',
          answer: item.message || formatFieldValue(item.field, item.value, ctx),
          source: item.source,
          fields: [],
        };
        followUpByKey.set(key, entry);
        followUps.push(entry);
      }
      followUpByKey.get(key).fields.push({
        field: item.field,
        label: FIELD_LABELS[item.field] ?? item.field,
        value: formatFieldValue(item.field, item.value, ctx),
        previous: item.previous != null ? formatFieldValue(item.field, item.previous, ctx) : null,
      });
    }
  }

  if (!followUps.length && Array.isArray(history) && history.length > 2) {
    for (let i = 1; i < history.length - 1; i++) {
      if (history[i]?.role === 'robot' && history[i + 1]?.role === 'operator') {
        followUps.push({
          question: history[i].text,
          answer: history[i + 1].text,
          source: 'answer',
          fields: [],
        });
      }
    }
  }

  const hard = reviewed?.intent?.hardConstraints ?? {};
  const opts = reviewed?.simulationOptions ?? {};
  const movement = {
    instructions: reviewed?.intent?.instructions?.trim() || null,
    doors: formatFieldValue('doors', opts.doors ?? (hard.avoidClosedDoors ? 'avoid_closed' : 'open_unlocked')),
    lockedDoors: formatFieldValue('skipLockedDoors', String(hard.skipLockedDoors === true)),
    doorTools: formatFieldValue('startWithDoorTools', String(opts.startWithDoorTools === true), ctx),
    smoke: formatFieldValue('stopOnSmoke', String(hard.stopOnSmoke === true)),
    stepLimit: formatFieldValue('stepLimit', String(opts.stepLimit ?? 512)),
    finish: hard.stopOnSmoke
      ? 'Return to entry with evidence unless smoke interrupts the run'
      : 'Return to entry point with evidence before reporting',
    surroundings: reviewed?.intent?.nearbyRadius ? nearbyDescription(reviewed.intent) : null,
    style: {
      speed: effective.speed ?? 'high',
      thoroughness: effective.thoroughness ?? 'balanced',
      carefulness: effective.carefulness ?? 'balanced',
    },
  };

  const comparison = compareBaselineAndGuided(baseline, reviewed, baselineNote);

  return {
    explicitChoices,
    defaults,
    issues,
    followUps,
    movement,
    comparison,
    rawChoices: normalizedChoices,
  };
}

/**
 * Builds the exact Section 16 paired comparison JSON consumed directly by evaluate-missions.mjs:
 * { baseline: { name, room, intent, simulationOptions }, guided: { name, room, intent, simulationOptions }, opening, clarificationCount }
 */
export function buildPairedExportJson(baseline, guided, { opening = null, clarificationCount = 0 } = {}) {
  if (!baseline?.intent || !baseline?.simulationOptions || !guided?.room || !guided?.intent || !guided?.simulationOptions) {
    return null;
  }
  const initial = String(opening ?? baseline.initialMessage ?? '').trim().slice(0, MAX_INITIAL_MESSAGE);
  const count = Number.isInteger(clarificationCount) && clarificationCount >= 0 ? clarificationCount : 0;
  const room = structuredClone(guided.room);
  const name = guided.name || 'Room inspection';
  return {
    baseline: {
      name,
      room: structuredClone(room),
      intent: structuredClone(baseline.intent),
      simulationOptions: structuredClone(baseline.simulationOptions),
    },
    guided: {
      name,
      room,
      intent: structuredClone(guided.intent),
      simulationOptions: structuredClone(guided.simulationOptions),
    },
    opening: initial,
    clarificationCount: count,
  };
}

const META_STORAGE_PREFIX = 'prometheus.valerian.missionMeta.';

export function saveMissionCoordinationMeta(agentId, meta, storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  if (!agentId || !storage || !meta) return;
  try {
    storage.setItem(META_STORAGE_PREFIX + agentId, JSON.stringify(meta));
  } catch { /* Storage is optional convenience metadata. */ }
}

export function loadMissionCoordinationMeta(agentId, storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null) {
  if (!agentId || !storage) return null;
  try {
    const raw = storage.getItem(META_STORAGE_PREFIX + agentId);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Builds the downloadable mission specification JSON document for transparent review.
 */
export function buildMissionReviewJson(reviewed, {
  expectedRevision = null,
  workflowStage = 'planning',
  choices = [],
  draft = {},
  history = [],
  baseline = null,
  baselineNote = null,
  clarificationCount = 0,
  specification = null,
} = {}) {
  const transparent = buildTransparentReview(reviewed, { choices, draft, history, baseline, baselineNote });
  const pair = buildPairedExportJson(baseline, reviewed, {
    opening: baseline?.initialMessage,
    clarificationCount,
  });
  let parsedRoom = null;
  if (reviewed?.room?.configuration) {
    try { parsedRoom = JSON.parse(reviewed.room.configuration); } catch { parsedRoom = null; }
  }
  return {
    schemaVersion: 1,
    format: 'prometheus.mission-specification-review',
    exportedAt: new Date().toISOString(),
    workflowStage,
    expectedRevision,
    clarificationCount: Number.isInteger(clarificationCount) && clarificationCount >= 0 ? clarificationCount : 0,
    mission: reviewed ? {
      name: reviewed.name,
      room: {
        id: reviewed.room?.id ?? null,
        name: reviewed.room?.name ?? null,
        revision: reviewed.room?.revision ?? null,
        configuration: parsedRoom,
      },
      intent: reviewed.intent ?? null,
      simulationOptions: reviewed.simulationOptions ?? null,
    } : null,
    ...(specification ? { taskSpecification: specification } : {}),
    transparency: {
      explicitChoices: transparent.explicitChoices,
      defaults: transparent.defaults,
      followUps: transparent.followUps,
      movement: transparent.movement,
      choices: transparent.rawChoices,
    },
    baseline: baseline ? {
      available: true,
      initialMessage: baseline.initialMessage,
      intent: baseline.intent,
      simulationOptions: baseline.simulationOptions,
      ...(baselineNote ? { note: baselineNote } : {}),
    } : {
      available: false,
      note: transparent.comparison.note,
    },
    ...(pair ? { evaluationPair: pair } : {}),
    comparison: {
      available: transparent.comparison.available,
      identical: transparent.comparison.identical,
      differenceCount: transparent.comparison.differenceCount,
      fields: transparent.comparison.rows,
    },
  };
}

export function downloadJsonFile(documentData, filename = 'mission-specification.json') {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'mission-specification.json';
  const json = JSON.stringify(documentData, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName.endsWith('.json') ? safeName : `${safeName}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Renders the 5-stage Coordination Workflow Indicator into `root`.
 */
export function renderWorkflowIndicator(root, workflowState) {
  if (!root || !workflowState) return;
  root.classList.add('mc-workflow');
  root.setAttribute('aria-label', 'Coordination workflow');
  root.dataset.workflowStage = workflowState.active;

  const header = document.createElement('div');
  header.className = 'mc-workflow-head';
  const title = document.createElement('span');
  title.className = 'mc-workflow-title';
  title.textContent = 'Coordination workflow';
  const badge = document.createElement('span');
  badge.className = 'mc-workflow-active-badge';
  badge.dataset.testid = 'mission-workflow-active';
  badge.textContent = workflowState.revisingFromReflection
    ? `${workflowState.activeLabel} · revising from reflection`
    : workflowState.activeLabel;
  header.append(title, badge);

  const list = document.createElement('ol');
  list.className = 'mc-workflow-steps';
  for (const [index, stage] of workflowState.stages.entries()) {
    const item = document.createElement('li');
    item.className = `mc-workflow-step is-${stage.status}`;
    item.dataset.stage = stage.id;
    item.dataset.status = stage.status;
    if (stage.status === 'active') item.setAttribute('aria-current', 'step');
    const num = document.createElement('span');
    num.className = 'mc-workflow-num';
    num.textContent = stage.status === 'completed' ? '✓' : String(index + 1);
    const label = document.createElement('span');
    label.className = 'mc-workflow-label';
    label.textContent = stage.label;
    item.append(num, label);
    list.append(item);
  }

  const caption = document.createElement('p');
  caption.className = 'mc-workflow-detail';
  caption.textContent = workflowState.detail;

  root.replaceChildren(header, list, caption);
}

/**
 * Mounts the prominent Capabilities, Limitations & Examples trigger button and panel.
 * Clicking an example invokes `onSelectExample(prompt)` if provided.
 */
export function mountCapabilitiesGuide(root, { onSelectExample = null, panelId = 'mission-capabilities-panel' } = {}) {
  root.replaceChildren();
  root.classList.add('mc-capabilities-host');

  const bar = document.createElement('div');
  bar.className = 'mc-capabilities-bar';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'mc-capabilities-btn';
  toggle.dataset.testid = 'mission-capabilities-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', panelId);
  toggle.innerHTML = '<span class="mc-capabilities-btn-icon" aria-hidden="true">?</span><span>What can the robot do?</span><span class="mc-capabilities-btn-sub">Capabilities, limitations &amp; examples</span>';

  bar.append(toggle);

  const panel = document.createElement('section');
  panel.id = panelId;
  panel.className = 'mc-capabilities-panel';
  panel.dataset.testid = 'mission-capabilities-panel';
  panel.setAttribute('aria-label', CAPABILITIES_GUIDE.title);
  panel.hidden = true;

  const head = document.createElement('div');
  head.className = 'mc-capabilities-panel-head';
  const heading = document.createElement('h4');
  heading.className = 'mc-capabilities-heading';
  heading.textContent = CAPABILITIES_GUIDE.title;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mc-btn-subtle';
  closeBtn.dataset.testid = 'mission-capabilities-close';
  closeBtn.textContent = 'Close';
  head.append(heading, closeBtn);

  const intro = document.createElement('p');
  intro.className = 'mc-capabilities-intro';
  intro.textContent = CAPABILITIES_GUIDE.intro;

  const grid = document.createElement('div');
  grid.className = 'mc-capabilities-grid';

  const capCol = document.createElement('div');
  capCol.className = 'mc-cap-card';
  const capTitle = document.createElement('h5');
  capTitle.textContent = 'What the robot can do';
  capCol.append(capTitle);
  for (const group of CAPABILITIES_GUIDE.capabilities) {
    const sub = document.createElement('p');
    sub.className = 'mc-cap-subheading';
    sub.textContent = group.heading;
    const ul = document.createElement('ul');
    ul.className = 'mc-cap-list';
    for (const text of group.items) {
      const li = document.createElement('li');
      li.textContent = text;
      ul.append(li);
    }
    capCol.append(sub, ul);
  }

  const limCol = document.createElement('div');
  limCol.className = 'mc-cap-card mc-cap-card-warn';
  const limTitle = document.createElement('h5');
  limTitle.textContent = 'Limitations';
  const limList = document.createElement('ul');
  limList.className = 'mc-cap-list';
  for (const text of CAPABILITIES_GUIDE.limitations) {
    const li = document.createElement('li');
    li.textContent = text;
    limList.append(li);
  }
  limCol.append(limTitle, limList);

  grid.append(capCol, limCol);

  const examplesSection = document.createElement('div');
  examplesSection.className = 'mc-examples-section';
  const exTitle = document.createElement('h5');
  exTitle.textContent = 'Example prompts';
  const exList = document.createElement('div');
  exList.className = 'mc-examples-list';
  for (const example of CAPABILITIES_GUIDE.examples) {
    const card = document.createElement('div');
    card.className = 'mc-example-card';
    const meta = document.createElement('div');
    meta.className = 'mc-example-meta';
    const label = document.createElement('strong');
    label.textContent = example.label;
    const pill = document.createElement('span');
    pill.className = 'mc-pill';
    pill.textContent = example.badge;
    meta.append(label, pill);

    const quote = document.createElement('p');
    quote.className = 'mc-example-prompt';
    quote.textContent = `“${example.prompt}”`;

    card.append(meta, quote);
    if (typeof onSelectExample === 'function') {
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'mc-btn-subtle mc-example-use';
      useBtn.dataset.examplePrompt = example.prompt;
      useBtn.textContent = 'Use example';
      useBtn.onclick = () => {
        setOpen(false);
        onSelectExample(example.prompt);
      };
      card.append(useBtn);
    }
    exList.append(card);
  }
  examplesSection.append(exTitle, exList);

  panel.append(head, intro, grid, examplesSection);
  root.append(bar, panel);

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('is-open', open);
  }

  toggle.onclick = () => setOpen(panel.hidden);
  closeBtn.onclick = () => {
    setOpen(false);
    toggle.focus();
  };
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });

  return { setOpen, isOpen: () => !panel.hidden };
}

/**
 * Renders transparent breakdown (explicit choices, defaults, follow-ups, movement instructions,
 * and baseline vs guided comparison) using non-<dd> semantic markup so review <dl>/<dd> counts stay intact.
 */
export function renderTransparentSections(root, transparent, {
  testIdPrefix = 'mission-review',
  reviewed = null,
  onDownloadPair = null,
} = {}) {
  root.replaceChildren();
  if (!transparent) return;
  root.classList.add('mc-transparent');

  // 1. Explicit choices vs Defaults grid
  const split = document.createElement('div');
  split.className = 'mc-review-split';

  const explicitCard = document.createElement('div');
  explicitCard.className = 'mc-review-card';
  explicitCard.dataset.testid = `${testIdPrefix}-choices`;
  const explicitHead = document.createElement('h5');
  explicitHead.textContent = `Explicit choices (${transparent.explicitChoices.length})`;
  explicitCard.append(explicitHead);
  if (transparent.explicitChoices.length) {
    const ul = document.createElement('ul');
    ul.className = 'mc-provenance-list';
    for (const item of transparent.explicitChoices) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'mc-provenance-row';
      const name = document.createElement('span');
      name.className = 'mc-provenance-field';
      name.textContent = item.label;
      const badge = document.createElement('span');
      badge.className = `mc-source-badge is-${item.tone}`;
      badge.textContent = item.sourceLabel;
      row.append(name, badge);
      const val = document.createElement('div');
      val.className = 'mc-provenance-value';
      val.textContent = item.previous ? `${item.displayValue} (was: ${item.previous})` : item.displayValue;
      li.append(row, val);
      ul.append(li);
    }
    explicitCard.append(ul);
  } else {
    const empty = document.createElement('p');
    empty.className = 'mc-muted';
    empty.textContent = 'No explicit choices recorded yet.';
    explicitCard.append(empty);
  }

  const defaultsCard = document.createElement('div');
  defaultsCard.className = 'mc-review-card';
  defaultsCard.dataset.testid = `${testIdPrefix}-defaults`;
  const defaultsHead = document.createElement('h5');
  defaultsHead.textContent = `Defaults applied (${transparent.defaults.length})`;
  defaultsCard.append(defaultsHead);
  if (transparent.defaults.length) {
    const ul = document.createElement('ul');
    ul.className = 'mc-provenance-list';
    for (const item of transparent.defaults) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'mc-provenance-row';
      const name = document.createElement('span');
      name.className = 'mc-provenance-field';
      name.textContent = item.label;
      const badge = document.createElement('span');
      badge.className = 'mc-source-badge is-default';
      badge.textContent = 'Default';
      row.append(name, badge);
      const val = document.createElement('div');
      val.className = 'mc-provenance-value';
      val.textContent = item.displayValue;
      li.append(row, val);
      ul.append(li);
    }
    defaultsCard.append(ul);
  } else {
    const empty = document.createElement('p');
    empty.className = 'mc-muted';
    empty.textContent = 'All mission parameters were explicitly chosen.';
    defaultsCard.append(empty);
  }

  split.append(explicitCard, defaultsCard);

  // 2. Movement instructions, hard constraints & preferences
  const movementCard = document.createElement('div');
  movementCard.className = 'mc-review-card mc-movement-card';
  movementCard.dataset.testid = `${testIdPrefix}-movement`;
  const moveHead = document.createElement('h5');
  moveHead.textContent = 'Movement instructions, hard constraints & preferences';
  const moveRule = document.createElement('p');
  moveRule.className = 'mc-movement-rule';
  moveRule.textContent = transparent.movement.instructions
    ? `Navigation rule: ${transparent.movement.instructions}`
    : 'No custom movement rule — standard autonomous route planning applies.';

  const hardTitle = document.createElement('p');
  hardTitle.className = 'mc-cap-subheading';
  hardTitle.textContent = 'Hard constraints';
  const moveChips = document.createElement('ul');
  moveChips.className = 'mc-constraint-list';
  const constraintRows = [
    `Doors: ${transparent.movement.doors}`,
    `Locked doors: ${transparent.movement.lockedDoors}`,
    `Door tools: ${transparent.movement.doorTools}`,
    `Smoke: ${transparent.movement.smoke}`,
    `Budget: ${transparent.movement.stepLimit}`,
    `Finish: ${transparent.movement.finish}`,
  ];
  if (transparent.movement.surroundings) constraintRows.push(transparent.movement.surroundings);
  for (const text of constraintRows) {
    const li = document.createElement('li');
    li.textContent = text;
    moveChips.append(li);
  }

  const prefTitle = document.createElement('p');
  prefTitle.className = 'mc-cap-subheading';
  prefTitle.textContent = 'Search preferences';
  const prefChips = document.createElement('ul');
  prefChips.className = 'mc-constraint-list';
  for (const text of [
    `Speed: ${formatFieldValue('speed', transparent.movement.style.speed)}`,
    `Thoroughness: ${formatFieldValue('thoroughness', transparent.movement.style.thoroughness)}`,
    `Carefulness: ${formatFieldValue('carefulness', transparent.movement.style.carefulness)}`,
  ]) {
    const li = document.createElement('li');
    li.textContent = text;
    prefChips.append(li);
  }
  movementCard.append(moveHead, moveRule, hardTitle, moveChips, prefTitle, prefChips);

  // 3. Follow-up clarifications & corrections
  const followUpCard = document.createElement('div');
  followUpCard.className = 'mc-review-card';
  followUpCard.dataset.testid = `${testIdPrefix}-followups`;
  const followHead = document.createElement('h5');
  followHead.textContent = `Follow-up answers (${transparent.followUps.length})`;
  followUpCard.append(followHead);
  if (transparent.followUps.length) {
    const ol = document.createElement('ol');
    ol.className = 'mc-followup-list';
    for (const item of transparent.followUps) {
      const li = document.createElement('li');
      const q = document.createElement('div');
      q.className = 'mc-followup-q';
      q.textContent = `Q: ${item.question}`;
      const a = document.createElement('div');
      a.className = 'mc-followup-a';
      a.textContent = `A: ${item.answer}`;
      li.append(q, a);
      if (item.fields?.length) {
        const meta = document.createElement('div');
        meta.className = 'mc-followup-meta';
        meta.textContent = 'Updated: ' + item.fields
          .map(f => `${f.label} → ${f.value}${f.previous ? ` (was ${f.previous})` : ''}`)
          .join('; ');
        li.append(meta);
      }
      ol.append(li);
    }
    followUpCard.append(ol);
  } else {
    const empty = document.createElement('p');
    empty.className = 'mc-muted';
    empty.textContent = 'None — no follow-up clarifications were needed.';
    followUpCard.append(empty);
  }

  // 4. Single-prompt baseline vs Guided comparison
  const compCard = document.createElement('div');
  compCard.className = 'mc-review-card mc-comparison-card';
  compCard.dataset.testid = `${testIdPrefix}-baseline-comparison`;
  const compHead = document.createElement('div');
  compHead.className = 'mc-comparison-head';
  const compTitle = document.createElement('h5');
  compTitle.textContent = 'Baseline vs. guided specification';
  compHead.append(compTitle);

  const comp = transparent.comparison;
  if (comp.available) {
    const summaryPill = document.createElement('span');
    summaryPill.className = `mc-pill ${comp.differenceCount ? 'is-changed' : 'is-same'}`;
    summaryPill.dataset.testid = `${testIdPrefix}-baseline-diff-count`;
    summaryPill.textContent = comp.differenceCount
      ? `${comp.differenceCount} ${comp.differenceCount === 1 ? 'difference' : 'differences'}`
      : 'Identical to baseline';
    compHead.append(summaryPill);
    compCard.append(compHead);

    const promptNote = document.createElement('p');
    promptNote.className = 'mc-baseline-prompt';
    promptNote.textContent = `Initial single prompt: “${comp.initialMessage}”`;
    compCard.append(promptNote);

    const tableWrap = document.createElement('div');
    tableWrap.className = 'mc-table-wrap';
    const table = document.createElement('table');
    table.className = 'mc-comparison-table';
    table.innerHTML = '<thead><tr><th scope="col">Setting</th><th scope="col">Single-prompt baseline</th><th scope="col">Guided specification</th><th scope="col">Status</th></tr></thead>';
    const tbody = document.createElement('tbody');
    for (const row of comp.rows) {
      const tr = document.createElement('tr');
      if (row.changed) tr.className = 'is-changed';
      tr.dataset.field = row.field;
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = row.label;
      const tdBase = document.createElement('td');
      tdBase.textContent = row.baselineText;
      const tdGuided = document.createElement('td');
      tdGuided.textContent = row.guidedText;
      const tdStatus = document.createElement('td');
      const statusBadge = document.createElement('span');
      statusBadge.className = `mc-diff-badge ${row.changed ? 'is-changed' : 'is-same'}`;
      statusBadge.textContent = row.changed ? 'Changed' : 'Same';
      tdStatus.append(statusBadge);
      tr.append(th, tdBase, tdGuided, tdStatus);
      tbody.append(tr);
    }
    table.append(tbody);
    tableWrap.append(table);
    compCard.append(tableWrap);

    if (typeof onDownloadPair === 'function') {
      const pairBar = document.createElement('div');
      pairBar.className = 'mc-review-actions';
      const pairBtn = document.createElement('button');
      pairBtn.type = 'button';
      pairBtn.className = 'mc-btn-subtle';
      pairBtn.dataset.testid = `${testIdPrefix}-download-pair`;
      pairBtn.textContent = 'Download A/B pair JSON';
      pairBtn.onclick = onDownloadPair;
      pairBar.append(pairBtn);
      compCard.append(pairBar);
    }
  } else {
    compCard.append(compHead);
    const note = document.createElement('p');
    note.className = 'mc-muted';
    note.textContent = comp.note;
    compCard.append(note);
  }

  root.append(split, movementCard, followUpCard, compCard);

  if (reviewed?.intent && reviewed?.simulationOptions) {
    const technical = document.createElement('details');
    technical.className = 'mc-technical-json';
    technical.dataset.testid = `${testIdPrefix}-json-details`;
    const summary = document.createElement('summary');
    summary.textContent = 'Technical specification JSON';
    const pre = document.createElement('pre');
    pre.dataset.testid = `${testIdPrefix}-json-preview`;
    pre.textContent = JSON.stringify({
      intent: reviewed.intent,
      simulationOptions: reviewed.simulationOptions,
    }, null, 2);
    technical.append(summary, pre);
    root.append(technical);
  }
}
