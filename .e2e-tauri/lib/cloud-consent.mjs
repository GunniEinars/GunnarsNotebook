/**
 * The ONE native cloud-consent interaction for every harness.
 *
 * WHY THIS EXISTS
 *   The B2 consent gate is mandatory for an Atlas cloud chat turn: the turn is
 *   suspended until a person answers `CloudConsentBar`. `atlas-e2e.mjs` predated
 *   that gate and only waited for the chat input to re-enable, so its first
 *   cloud turn never dispatched and the suite died with "chat turn did not
 *   finish within the timeout". That was a harness limitation, not a product
 *   finding — the consent-specific native harness already passed 16/16.
 *
 *   This module is the missing interaction, shared by the harnesses instead of
 *   copied into each one. It answers the REAL prompt through the REAL button.
 *   It never manufactures consent in storage, never calls the consent store
 *   directly, and never disables the gate.
 *
 * SAFETY RULES (each load-bearing)
 *   • Approval is bound to an EXPECTED destination. With no expected destination
 *     configured, a prompt is an error: a harness must never auto-approve an
 *     arbitrary or unexpected real-provider request.
 *   • Provider, model and endpoint must match exactly (the endpoint modulo a
 *     trailing slash). A mismatch refuses BEFORE the button is clicked.
 *   • The displayed project/scope must match the route the harness is on.
 *   • While the prompt is open, no provider request may appear (proved by the
 *     caller's own request counter). A dispatch before approval is a failure.
 *   • Denial is a first-class answer (`keep-local`), and the caller asserts that
 *     nothing was sent.
 *
 * What this module deliberately does NOT do: decide consent, create a grant,
 * inspect credentials, or call provider endpoints.
 */
import seleniumPkg from 'selenium-webdriver';

const { By } = seleniumPkg;

export const CONSENT_BAR_SELECTOR = '[data-testid="cloud-consent-bar"]';
export const CONSENT_BUTTONS = Object.freeze({
  request: 'cloud-consent-allow-request',
  conversation: 'cloud-consent-allow-conversation',
  deny: 'cloud-consent-keep-local',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normaliseEndpoint(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

/** The first visible consent prompt, or null. Re-queried on every call. */
export async function findConsentBar(driver) {
  let bars;
  try {
    bars = await driver.findElements(By.css(CONSENT_BAR_SELECTOR));
  } catch {
    return null;
  }
  return bars.length ? bars[0] : null;
}

/** Read what the prompt actually discloses. `bar` is kept for the click. */
export async function readConsentBar(driver) {
  const bar = await findConsentBar(driver);
  if (!bar) return null;
  const meta = {};
  for (const attr of [
    'data-cloud-consent-id',
    'data-cloud-consent-trigger',
    'data-cloud-consent-provider',
    'data-cloud-consent-model',
    'data-cloud-consent-endpoint',
    'data-cloud-consent-fallbacks',
    'data-cloud-consent-project',
    'data-cloud-consent-scope',
    'data-cloud-consent-project-name',
    'data-cloud-consent-scope-hint',
  ]) {
    meta[attr.replace('data-cloud-consent-', '')] = await bar.getAttribute(attr);
  }
  meta.text = await bar.getText();
  const buttons = await bar.findElements(By.css('button[data-testid^="cloud-consent-"]'));
  meta.buttonIds = [];
  for (const button of buttons) {
    meta.buttonIds.push(await button.getAttribute('data-testid'));
  }
  return { bar, meta };
}

/**
 * Refuse a prompt whose disclosed destination does not match the fixture the
 * harness configured. Throws with the disclosure in the message, so a failure
 * says what the app asked to contact instead of blaming the timeout.
 */
export function assertConsentDestination(meta, expected) {
  if (!expected) {
    throw new Error(
      'Refusing to answer a cloud-consent prompt: this harness has no expected ' +
        `fixture destination configured (disclosed: ${meta.provider} / ${meta.model} / ${meta.endpoint}).`,
    );
  }
  const mismatch = [];
  if (String(meta.provider) !== String(expected.provider)) {
    mismatch.push(`provider "${meta.provider}" ≠ "${expected.provider}"`);
  }
  if (String(meta.model) !== String(expected.model)) {
    mismatch.push(`model "${meta.model}" ≠ "${expected.model}"`);
  }
  if (expected.endpoint !== undefined && normaliseEndpoint(meta.endpoint) !== normaliseEndpoint(expected.endpoint)) {
    mismatch.push(`endpoint "${meta.endpoint}" ≠ "${expected.endpoint}"`);
  }
  if (expected.forbidFallbacks === true && String(meta.fallbacks ?? '').trim() !== '') {
    mismatch.push(`fallback recipients "${meta.fallbacks}" are not permitted by this fixture`);
  }
  if (expected.scope && String(meta.scope) !== String(expected.scope)) {
    mismatch.push(`scope "${meta.scope}" ≠ "${expected.scope}"`);
  }
  if (expected.projectId !== undefined && String(meta.project) !== String(expected.projectId ?? '')) {
    mismatch.push(`project "${meta.project}" ≠ "${expected.projectId ?? ''}"`);
  }
  if (mismatch.length) {
    throw new Error(
      'Refusing to answer an UNEXPECTED cloud-consent prompt — ' +
        `${mismatch.join('; ')}. Disclosed text: ${JSON.stringify(String(meta.text ?? '').slice(0, 400))}`,
    );
  }
  return true;
}

async function clickConsent(bar, decision) {
  const testId = CONSENT_BUTTONS[decision];
  if (!testId) throw new Error(`unknown consent decision "${decision}"`);
  const button = await bar.findElement(By.css(`[data-testid="${testId}"]`));
  // Same interaction the consent-closure harness uses, so a long chat panel that
  // scrolls the bar is never a coordinate-click casualty. The app's own handler runs.
  await button.click().catch(async () => {
    await button.getAttribute('disabled').catch(() => null);
    throw new Error(`the consent button "${testId}" could not be clicked`);
  });
}

/**
 * Verify and answer ONE prompt.
 *
 * `decision` is `request`, `conversation` or `deny`. `countDispatches` is an
 * optional async counter for the requests this turn would send; when supplied,
 * the helper proves the count is STABLE while the prompt is open and returns
 * that pre-approval count.
 */
export async function resolveConsentThroughUi(
  driver,
  { expected, decision = 'request', countDispatches = null, settleMs = 300 } = {}
) {
  const found = await readConsentBar(driver);
  if (!found) throw new Error('no cloud-consent prompt is on screen');
  assertConsentDestination(found.meta, expected);

  let preApprovalDispatchCount = null;
  if (countDispatches) {
    const before = await countDispatches();
    await sleep(settleMs);
    const after = await countDispatches();
    if (after !== before) {
      throw new Error(
        `a provider request was made while the consent prompt was still open ` +
          `(${before} → ${after}); approval must precede dispatch`,
      );
    }
    preApprovalDispatchCount = after;
  }

  await clickConsent(found.bar, decision);
  return {
    ...found.meta,
    decision,
    preApprovalDispatchCount,
    answeredAt: new Date().toISOString(),
  };
}

/** Wait (bounded) for a prompt, then read it. Useful for denial scenarios. */
export async function waitForConsentBar(driver, timeoutMs = 20000, pollMs = 200) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await readConsentBar(driver);
    if (found) return found;
    if (Date.now() >= deadline) return null;
    await sleep(pollMs);
  }
}
