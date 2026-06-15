/**
 * CatchUp Module — Dual-Profile Architecture
 * 
 * Exports handlers and routing logic for local and cloud CatchUp execution.
 */

export * from './types';
export { LocalCatchUpHandler } from './LocalCatchUpHandler';
export { CloudCatchUpHandler } from './CloudCatchUpHandler';

import { type CatchUpMode, type CatchUpRoutingDecision, LOCAL_CATCHUP_POLICY, CLOUD_CATCHUP_POLICY } from './types';
import { LocalCatchUpHandler } from './LocalCatchUpHandler';
import { CloudCatchUpHandler } from './CloudCatchUpHandler';
import type { ICatchUpHandler } from './types';
import { getCloudService } from '../cloudProviderFactory';

/**
 * Singleton instances
 */
const localHandler = new LocalCatchUpHandler();
const cloudHandler = new CloudCatchUpHandler();

/**
 * Route CatchUp execution based on provider and configuration
 */
export function routeCatchUp(
    aiProvider: 'ollama' | 'hybrid' | 'openrouter',
    contentSize: number,
    explicitPreference?: 'local' | 'cloud',
    hasSelectedDocuments?: boolean,
    willUseRAG?: boolean
): CatchUpRoutingDecision {
    const cloudService = getCloudService();
    const hasCloudConfigured = cloudService.isConfigured();

    // Explicit preference wins
    if (explicitPreference === 'local') {
        return {
            mode: 'local',
            handler: localHandler,
            policy: LOCAL_CATCHUP_POLICY,
            reason: 'Explicit local preference',
        };
    }

    if (explicitPreference === 'cloud' && hasCloudConfigured) {
        return {
            mode: 'cloud',
            handler: cloudHandler,
            policy: CLOUD_CATCHUP_POLICY,
            reason: 'Explicit cloud preference',
        };
    }

    // Provider-based routing
    if (aiProvider === 'openrouter' && hasCloudConfigured) {
        return {
            mode: 'cloud',
            handler: cloudHandler,
            policy: CLOUD_CATCHUP_POLICY,
            reason: 'OpenRouter provider with cloud available',
        };
    }

    if (aiProvider === 'hybrid' && hasCloudConfigured) {
        // Hybrid mode: CatchUp defaults to cloud for thorough extraction
        // Local 4B is only for ultra-fast note creation (simple dump)
        // Route to cloud when:
        // - Content > 500 chars (needs more processing)
        // - OR has documents/RAG (complex)
        // - OR explicitly wants extraction (not just saving note)
        if (contentSize > 500 || willUseRAG || hasSelectedDocuments) {
            return {
                mode: 'cloud',
                handler: cloudHandler,
                policy: CLOUD_CATCHUP_POLICY,
                reason: willUseRAG || hasSelectedDocuments
                    ? 'Hybrid mode with document processing (RAG/selected docs)'
                    : 'Hybrid mode with content > 500 chars (thorough extraction)',
            };
        }
        // Ultra-small content: use local for fast note creation
        return {
            mode: 'local',
            handler: localHandler,
            policy: LOCAL_CATCHUP_POLICY,
            reason: 'Hybrid mode with tiny content (<=500 chars) - fast local note',
        };
    }

    // Default: local only (no cloud available)
    return {
        mode: 'local',
        handler: localHandler,
        policy: LOCAL_CATCHUP_POLICY,
        reason: hasCloudConfigured
            ? 'Default to local (no cloud preference set)'
            : 'No cloud configured, using local',
    };
}

/**
 * Get handler by mode
 */
export function getCatchUpHandler(mode: CatchUpMode): ICatchUpHandler {
    return mode === 'local' ? localHandler : cloudHandler;
}


