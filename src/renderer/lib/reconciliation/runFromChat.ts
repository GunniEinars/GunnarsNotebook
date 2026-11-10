/**
 * The chat-side adapter for a full reconciliation.
 *
 * It reuses the enclosing turn's LIVE cloud authorization as an operation-scoped
 * grant (the same rule artifact repair uses), and re-checks it before every
 * section request. It never mints a background grant and never falls back to a
 * provider the grant did not name.
 */

import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
  type FeatureCloudGate,
} from '../featureCloudConsent';
import { cloudAvailable } from '../aiRouting';
import { isTurnCloudAuthorizationActive, type TurnCloudAuthorization } from '../cloudConsent';
import type { ReconciliationModel } from './analysis';

export interface ChatReconciliationModelInput {
  projectId: string;
  projectName?: string;
  surface: 'interactive' | 'headless';
  authorization?: TurnCloudAuthorization | null;
}

export interface ChatReconciliationModel {
  model: ReconciliationModel;
  canUseModel: boolean;
  refusalReason?: string;
}

export function isReconciliationCloudAvailable(
  authorization?: TurnCloudAuthorization | null
): boolean {
  return Boolean(
    authorization &&
      isTurnCloudAuthorizationActive(authorization) &&
      (authorization.recipients?.length ?? 0) > 0 &&
      cloudAvailable()
  );
}

export function createChatReconciliationModel(
  input: ChatReconciliationModelInput
): ChatReconciliationModel {
  if (!cloudAvailable()) {
    return {
      canUseModel: false,
      refusalReason:
        'A full document reconciliation needs a configured cloud model. Nothing was sent and nothing was changed.',
      model: {
        chat: async () => {
          throw new Error('no cloud model is configured');
        },
      },
    };
  }
  if (!input.authorization || !isTurnCloudAuthorizationActive(input.authorization)) {
    return {
      canUseModel: false,
      refusalReason:
        'A full document reconciliation needs an authorized cloud operation for this turn. Nothing was sent and nothing was changed.',
      model: {
        chat: async () => {
          throw new Error('no live cloud authorization');
        },
      },
    };
  }
  if ((input.authorization.recipients?.length ?? 0) === 0) {
    return {
      canUseModel: false,
      refusalReason:
        'The cloud authorization names no destination. Nothing was sent and nothing was changed.',
      model: {
        chat: async () => {
          throw new Error('no authorized destination');
        },
      },
    };
  }

  const model: ReconciliationModel = {
    async chat(prompt, systemPrompt, options) {
      const gate: FeatureCloudGate = await authorizeFeatureCloudDispatch({
        feature: 'reconciliation',
        subjectId: input.projectId,
        projectId: input.projectId,
        projectName: input.projectName,
        surface: input.surface,
        content: prompt,
        payload: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
        authorization: input.authorization,
      });
      if (!gate.allowed) throw new Error(gate.notice);
      const response = await featureCloudService(gate).chat(prompt, systemPrompt, options);
      return String(response?.response ?? '');
    },
  };
  return { model, canUseModel: true };
}
