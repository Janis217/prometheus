import { mountMissionRoomPicker } from './mission-rooms.js?v=training-1';
import { searchTargetLabels, targetTypes } from './simulation-actions.js?v=nearby-20';
import {
  ensureCoordinationStyles,
  mountCapabilitiesGuide,
  renderWorkflowIndicator,
  deriveWorkflowState,
  normalizeBaselinePayload,
  baselineMatchesRoom,
  buildTransparentReview,
  renderTransparentSections,
  buildMissionReviewJson,
  buildPairedExportJson,
  downloadJsonFile,
  saveMissionCoordinationMeta,
} from './mission-coordination.js?v=nearby-20';

const draftLabels = {
  objective: 'Objective',
  target: 'Target',
  searchGoal: 'Search goal',
  evidence: 'Evidence',
  nearbyRadius: 'Surroundings',
  nearbyTypes: 'Check for',
  doors: 'Door policy',
  speed: 'Speed',
  thoroughness: 'Thoroughness',
  carefulness: 'Carefulness',
  avoidClosedDoors: 'Avoid closed doors',
  skipLockedDoors: 'Skip locked doors',
  stopOnSmoke: 'If smoke appears',
  startWithDoorTools: 'Door tools',
  stepLimit: 'Step limit',
  instructions: 'Special instructions',
  finish: 'After search',
};

const targetLabel = value => value.split(',').map(target => (
  target === 'printed_fire_indicator' ? 'Printed fire indicator' : searchTargetLabels[target] ?? target
)).join(', ');

function nearbyDraft(intent) {
  return intent.nearbyRadius ? {
    nearbyRadius: String(intent.nearbyRadius),
    ...(intent.nearbyTypes?.length ? { nearbyTypes: intent.nearbyTypes.join(',') } : {}),
  } : {};
}

function renderDetails(list, values) {
  list.replaceChildren();
  for (const [field, label] of Object.entries(draftLabels)) {
    if (!Object.hasOwn(values, field)) continue;
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    definition.textContent = field === 'target' || field === 'nearbyTypes' ? targetLabel(values[field])
      : field === 'nearbyRadius' ? `Within ${values[field]} ${String(values[field]) === '1' ? 'tile' : 'tiles'} of each finding`
      : field === 'stopOnSmoke' && String(values[field]) === 'true' ? 'Stop in place and keep existing evidence'
      : field === 'stopOnSmoke' && String(values[field]) === 'false' ? 'Continue with one tile of visibility'
      : field === 'objective' && values.target && values.target !== 'printed_fire_indicator' ? `Find ${targetLabel(values.target)}`
      : values[field];
    definition.className = 'text-break';
    list.append(term, definition);
  }
}

export function mountMissionChat(root, {
  getSavedMission,
  submit,
  save,
  onStateChange = null,
  showWorkflow = true,
  getAgentId = null,
  isRevisingFromReflection = null,
}) {
  ensureCoordinationStyles();
  let busy = false;
  let chatState = { chatOpen: false, turnCount: 0, feedbackStatus: null, hasReview: false, hasDraft: false };

  function notifyState(next = {}) {
    chatState = { ...chatState, ...next };
    onStateChange?.(chatState);
    const workflowEl = showWorkflow ? root.querySelector('[data-chat-workflow]') : null;
    if (workflowEl) {
      const saved = getSavedMission?.();
      renderWorkflowIndicator(workflowEl, deriveWorkflowState({
        chatOpen: chatState.chatOpen,
        hasSavedMission: !!saved,
        turnCount: chatState.turnCount,
        feedbackStatus: chatState.feedbackStatus,
        hasReview: chatState.hasReview,
        hasDraft: chatState.hasDraft,
        revisingFromReflection: !!isRevisingFromReflection?.(),
      }));
    }
  }

  function clear() {
    root.hidden = true;
    root.replaceChildren();
    notifyState({ chatOpen: false, turnCount: 0, feedbackStatus: null, hasReview: false, hasDraft: false });
  }

  function start() {
    if (!root.hidden && root.childElementCount) {
      root.querySelector('textarea').focus();
      return;
    }
    const saved = getSavedMission();
    root.innerHTML = `<form data-testid="mission-chat">
      <fieldset>
        ${showWorkflow ? '<div data-chat-workflow data-testid="mission-workflow-indicator"></div>' : ''}
        <div data-room-picker></div>
        <div class="mc-chat-header-row">
          <h3 class="h6">Mission chat</h3>
        </div>
        <div data-capabilities-host></div>
        <p class="small text-muted" data-testid="mission-local-mode" hidden>Local mode · AI access is unavailable. Use short instructions or suggested answers. The local planner cannot follow custom movement rules.</p>
        <ol class="list-unstyled" aria-label="Mission draft messages" aria-live="polite" data-testid="mission-chat-messages"></ol>
        <div class="border rounded p-2 mb-2"><strong>Robot</strong>
          <p class="mb-1 text-break" role="status" data-testid="mission-chat-status">What should I do in this room? Messages are kept in this tab’s draft.</p>
          <div class="flex-wrap gap-2" aria-label="Suggested answers" data-testid="mission-chat-suggestions" hidden></div>
        </div>
        <dl class="small" aria-label="Extracted mission details" data-testid="mission-chat-draft"></dl>
        <label class="form-label d-block">Describe what the robot should do
          <textarea class="form-control" rows="3" maxlength="2000" required data-testid="mission-chat-input"></textarea>
        </label>
        <div class="d-flex flex-wrap gap-2 align-items-center">
          <button type="submit" class="btn btn-primary" data-testid="mission-chat-send">Send</button>
          <button type="button" class="btn btn-outline-ink" data-close-draft hidden>Close draft</button>
        </div>
        <section class="border rounded p-3 mt-2" aria-label="Mission review" data-testid="mission-chat-review" hidden>
          <h4 class="h6">Review mission</h4>
          <p data-review-room></p>
          <dl class="small" data-testid="mission-review-spec"></dl>
          <div data-review-transparent></div>
          <div class="mc-review-actions">
            <button type="button" class="btn btn-primary" data-testid="mission-chat-save">Save mission</button>
            <button type="button" class="btn btn-outline-ink btn-sm" data-testid="mission-review-download-json">Download mission JSON</button>
          </div>
        </section>
      </fieldset>
    </form>`;

    const form = root.querySelector('form');
    const message = form.querySelector('textarea');
    const status = form.querySelector('[role="status"]');
    const controls = form.querySelector('fieldset');
    controls.disabled = busy;
    const details = form.querySelector('[data-testid="mission-chat-draft"]');
    const messagesList = form.querySelector('[data-testid="mission-chat-messages"]');
    const review = form.querySelector('[data-testid="mission-chat-review"]');
    const reviewSpec = review.querySelector('[data-testid="mission-review-spec"]');
    const reviewTransparent = review.querySelector('[data-review-transparent]');
    const saveButton = review.querySelector('[data-testid="mission-chat-save"]');
    const downloadButton = review.querySelector('[data-testid="mission-review-download-json"]');

    mountCapabilitiesGuide(form.querySelector('[data-capabilities-host]'), {
      panelId: 'mission-chat-capabilities-panel',
      onSelectExample: prompt => {
        if (controls.disabled) return;
        message.value = prompt;
        message.focus();
      },
    });

    let sending = false;
    let draft = {};
    let roomKey;
    let reviewed = null;
    let history = [];
    let lastReply = '';
    let options = [];
    let choices = [];
    let baselineCaptured = false;
    let baselineRecord = null;
    let baselineNote = null;
    let openingMessage = null;
    let priorClarificationCount = 0;
    let sessionClarificationCount = 0;

    function resetRoomSession() {
      draft = {};
      history = [];
      lastReply = '';
      roomKey = undefined;
      choices = [];
      baselineCaptured = false;
      baselineRecord = null;
      baselineNote = null;
      openingMessage = null;
      priorClarificationCount = 0;
      sessionClarificationCount = 0;
    }

    const picker = mountMissionRoomPicker(form.querySelector('[data-room-picker]'), saved, {
      compact: true,
      defaultName: 'Room inspection',
      onChange: ({ room, simulationOptions, changedOption }) => {
        if (roomKey && JSON.stringify(room) !== roomKey) {
          resetRoomSession();
          suggest([]);
          status.textContent = 'What should I do in this room?';
        }
        if (changedOption === 'startWithDoorTools') draft.startWithDoorTools = String(simulationOptions.startWithDoorTools);
        if (!review.hidden) {
          reviewed = null;
          review.hidden = true;
          reviewTransparent.replaceChildren();
          status.textContent = 'Send a message to review the updated selection.';
        }
        const sameRoom = JSON.stringify(room) === roomKey;
        renderDetails(details, sameRoom ? draft : {});
        notifyState({
          chatOpen: true,
          turnCount: sameRoom ? Math.floor(history.length / 2) : 0,
          feedbackStatus: sameRoom ? chatState.feedbackStatus : null,
          hasReview: false,
          hasDraft: sameRoom && Object.keys(draft).length > 0,
        });
      },
    });

    if (saved?.intent) {
      const { objective, preferences, hardConstraints, instructions } = saved.intent;
      draft = {
        objective,
        ...nearbyDraft(saved.intent),
        ...(saved.simulationOptions ? {
          evidence: saved.simulationOptions.evidence,
          searchGoal: saved.simulationOptions.searchGoal,
          ...(saved.simulationOptions.doors ? { doors: saved.simulationOptions.doors } : {}),
          ...(saved.simulationOptions.stepLimit != null ? { stepLimit: String(saved.simulationOptions.stepLimit) } : {}),
          ...(typeof saved.simulationOptions.startWithDoorTools === 'boolean'
            ? { startWithDoorTools: String(saved.simulationOptions.startWithDoorTools) } : {}),
        } : {}),
        target: targetTypes(saved.intent).join(','),
        ...(instructions ? { instructions } : {}),
        ...preferences,
        ...Object.fromEntries(Object.entries(hardConstraints).map(([field, value]) => [field, String(value)])),
      };
      const initialSelection = picker.read();
      roomKey = JSON.stringify(initialSelection.room);
      priorClarificationCount = Number.isInteger(saved.clarificationCount) && saved.clarificationCount >= 0
        ? saved.clarificationCount : 0;
      if (saved.baseline && baselineMatchesRoom(saved.baseline, initialSelection.room)) {
        baselineRecord = normalizeBaselinePayload(saved.baseline, saved.baseline.initialMessage, initialSelection.room);
        baselineCaptured = !!baselineRecord;
        openingMessage = baselineRecord?.initialMessage ?? null;
      } else {
        // Revising an existing mission without a baseline in the same room does not fabricate a new baseline.
        baselineCaptured = true;
      }
      renderDetails(details, draft);
    }

    const close = form.querySelector('[data-close-draft]');
    close.hidden = !saved;
    close.onclick = clear;

    saveButton.onclick = async () => {
      if (busy || sending || !reviewed) return;
      try {
        const snapshotToSave = reviewed;
        const metaToStore = {
          revision: snapshotToSave.expectedRevision + 1,
          roomId: snapshotToSave.savedMission.room.id,
          roomRevision: snapshotToSave.savedMission.room.revision,
          choices: structuredClone(choices),
          history: structuredClone(history),
          clarificationCount: snapshotToSave.savedMission.clarificationCount ?? 0,
          baselineNote,
        };
        await save(snapshotToSave);
        saveMissionCoordinationMeta(getAgentId?.(), metaToStore);
        if (form.isConnected) clear();
      } catch (error) {
        status.textContent = error.message;
      }
    };

    downloadButton.onclick = () => {
      if (!reviewed?.savedMission) return;
      const totalClarifications = priorClarificationCount + sessionClarificationCount;
      const activeBaseline = baselineRecord && baselineMatchesRoom(baselineRecord, reviewed.savedMission.room)
        ? baselineRecord : null;
      const doc = buildMissionReviewJson(reviewed.savedMission, {
        expectedRevision: reviewed.expectedRevision,
        workflowStage: 'planning',
        choices,
        draft,
        history,
        baseline: activeBaseline,
        baselineNote,
        clarificationCount: totalClarifications,
      });
      downloadJsonFile(doc, `mission-specification-${reviewed.savedMission.name || 'room'}.json`);
    };

    const replies = form.querySelector('[data-testid="mission-chat-suggestions"]');
    function suggest(next) {
      options = next;
      replies.replaceChildren(...options.map(text => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline-ink btn-sm';
        button.textContent = text;
        button.onclick = () => {
          message.value = text;
          form.requestSubmit();
        };
        return button;
      }));
      replies.hidden = !options.length;
      replies.classList.toggle('d-flex', !!options.length);
    }

    function bubble(heading, text) {
      const part = document.createElement('div');
      const title = document.createElement('strong');
      const body = document.createElement('div');
      title.textContent = heading;
      body.className = 'text-break';
      body.style.whiteSpace = 'pre-wrap';
      body.textContent = text;
      part.append(title, body);
      return part;
    }

    // Enter sends, Shift+Enter starts a new line.
    message.onkeydown = event => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      form.requestSubmit();
    };

    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || sending) return;
      const previousOptions = options;
      let item;
      try {
        const selection = picker.read();
        const { room } = selection;
        const text = message.value.trim();
        if (!text) throw new Error('Enter a mission description.');
        const selectedKey = JSON.stringify(room);
        const sameRoom = selectedKey === roomKey;
        if (!sameRoom) resetRoomSession();

        sending = true;
        form.setAttribute('aria-busy', 'true');
        controls.disabled = true;
        // Show the message at once. The reply follows when the model has answered.
        item = document.createElement('li');
        item.className = 'border rounded p-2 mb-2';
        if (lastReply) item.append(bubble('Robot', lastReply));
        item.append(bubble(`You · ${room.name}, revision ${room.revision}`, text));
        messagesList.append(item);
        suggest([]);
        status.textContent = 'Thinking about your mission…';

        const result = await submit({
          ...selection,
          message: text,
          draft: sameRoom ? draft : {},
          history: sameRoom ? history.slice(-12) : [],
          previousSuggestions: sameRoom ? previousOptions : [],
          choices: sameRoom ? choices : [],
        });
        if (!form.isConnected) return;
        if (!result?.draft || !result.feedback?.message) throw new Error('Could not read the draft. Try again.');

        const feedback = result.feedback;
        form.querySelector('[data-testid="mission-local-mode"]').hidden = !result.localMode;
        draft = result.draft;
        choices = Array.isArray(result.choices) ? result.choices : [];
        if (['true', 'false'].includes(draft.startWithDoorTools)) picker.setDoorTools(draft.startWithDoorTools === 'true');
        roomKey = selectedKey;
        item = null;

        if (typeof result.clarificationCount === 'number' && Number.isFinite(result.clarificationCount) && result.clarificationCount >= 0) {
          sessionClarificationCount = Math.trunc(result.clarificationCount);
        } else if (feedback.status === 'clarify' || feedback.status === 'unsupported') {
          sessionClarificationCount += 1;
        }

        // Capture first non-help prompt and baseline once per room.
        if (!baselineCaptured) {
          const hasExtractedMissionField = Object.keys(draft).some(k => k !== 'questionsAsked' && k !== 'clarifications');
          const hasPromptChoice = choices.some(c => c && c.source && c.source !== 'saved' && c.source !== 'default');
          const isNonHelpTurn = result.baseline != null
            || (typeof result.baselineNote === 'string' && result.baselineNote.trim().length > 0)
            || hasExtractedMissionField
            || hasPromptChoice
            || feedback.status === 'unsupported'
            || feedback.status === 'review'
            || (typeof result.clarificationCount === 'number' && result.clarificationCount > 0);
          if (isNonHelpTurn) {
            baselineCaptured = true;
            openingMessage = text.slice(0, 2000);
            baselineNote = typeof result.baselineNote === 'string' && result.baselineNote.trim()
              ? result.baselineNote.trim() : null;
            baselineRecord = normalizeBaselinePayload(result.baseline, openingMessage, room);
          }
        }

        history.push({ role: 'operator', text }, { role: 'robot', text: feedback.message });
        lastReply = feedback.message;
        const offerDefaults = feedback.status === 'clarify' && result.suggestions?.length && !Object.values(draft).includes('conflict');
        suggest(feedback.review ? [] : [...(result.suggestions ?? []), ...(offerDefaults ? ['Use the defaults'] : [])]);

        const ready = feedback.review;
        const totalClarificationCount = priorClarificationCount + sessionClarificationCount;
        const activeBaseline = ready && baselineRecord && baselineMatchesRoom(baselineRecord, ready.room)
          ? baselineRecord : null;

        if (ready) {
          const savedMissionPayload = {
            ...ready,
            clarificationCount: totalClarificationCount,
            ...(activeBaseline ? { baseline: activeBaseline } : {}),
          };
          reviewed = { expectedRevision: result.expectedRevision, savedMission: savedMissionPayload };
          const { intent, simulationOptions } = ready;
          picker.setDoorTools(simulationOptions.startWithDoorTools === true);
          review.querySelector('[data-review-room]').textContent = `${ready.name} · ${ready.room.name}, revision ${ready.room.revision}`;
          renderDetails(reviewSpec, {
            objective: intent.objective,
            ...nearbyDraft(intent),
            target: targetTypes(intent).join(','),
            ...(intent.instructions ? { instructions: intent.instructions } : {}),
            finish: intent.hardConstraints.stopOnSmoke
              ? 'Return with evidence unless smoke interrupts the run'
              : 'Return to the entry point with evidence before reporting',
            ...intent.preferences,
            ...intent.hardConstraints,
            ...simulationOptions,
            startWithDoorTools: simulationOptions.startWithDoorTools ? 'Carry from start'
              : intent.hardConstraints.skipLockedDoors || intent.hardConstraints.avoidClosedDoors
                ? 'Leave at entry (door policy)' : 'Fetch from entry if needed',
            searchGoal: simulationOptions.searchGoal === 'first' ? 'First finding' : 'All reachable findings',
            evidence: simulationOptions.evidence === 'photo' ? 'Simulated photo' : 'Observation only',
            doors: simulationOptions.doors === 'avoid_closed' ? 'Avoid closed doors' : 'Try opening unlocked doors',
          });
          const transparent = buildTransparentReview(savedMissionPayload, {
            choices,
            draft,
            history,
            baseline: activeBaseline,
            baselineNote,
          });
          renderTransparentSections(reviewTransparent, transparent, {
            testIdPrefix: 'mission-review',
            reviewed: savedMissionPayload,
            onDownloadPair: activeBaseline ? () => {
              const pair = buildPairedExportJson(activeBaseline, savedMissionPayload, {
                opening: activeBaseline.initialMessage || openingMessage,
                clarificationCount: totalClarificationCount,
              });
              if (pair) downloadJsonFile(pair, `mission-pair-${ready.name || 'room'}.json`);
            } : null,
          });
        } else {
          reviewed = null;
          reviewTransparent.replaceChildren();
        }

        renderDetails(details, ready ? {} : draft);
        review.hidden = !ready;
        message.value = '';
        status.textContent = feedback.message;
        notifyState({
          chatOpen: true,
          turnCount: Math.floor(history.length / 2),
          feedbackStatus: feedback.status,
          hasReview: !!ready,
          hasDraft: Object.keys(draft).length > 0,
        });
      } catch (error) {
        if (item) {
          item.remove();
          suggest(previousOptions);
        }
        status.textContent = error.message;
      } finally {
        sending = false;
        form.removeAttribute('aria-busy');
        controls.disabled = busy;
        if (form.isConnected && !busy) message.focus();
      }
    };

    root.hidden = false;
    notifyState({
      chatOpen: true,
      turnCount: 0,
      feedbackStatus: null,
      hasReview: false,
      hasDraft: Object.keys(draft).length > 0,
    });
  }

  clear();
  return {
    start,
    clear,
    setBusy(value) {
      busy = value;
      const controls = root.querySelector('fieldset');
      if (controls) controls.disabled = value || controls.form.matches('[aria-busy="true"]');
    },
  };
}
