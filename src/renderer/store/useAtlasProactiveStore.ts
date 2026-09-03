/**
 * The live delivery pipe for a message Atlas sends without being asked.
 *
 * `ChatInterface.tsx` never unmounts (`Layout.tsx` only CSS-slides it), so
 * this store doesn't need a "queue while the panel is closed, drain on
 * remount" design — it just needs one place `atlasMessenger.ts` (and
 * `reportingLayer.ts`'s routine narration) can push into from anywhere, that
 * the always-mounted chat panel subscribes to, plus an unread count `Layout.tsx`
 * clears when the panel becomes visible.
 *
 * Durability lives elsewhere: `agentController.recordAssistantNotice()` writes
 * the same message into the persisted conversation history. This store is
 * purely the in-session live-append + badge mechanism.
 */

import { create } from 'zustand';

export interface AtlasProactiveMessage {
  id: string;
  content: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

interface AtlasProactiveState {
  messages: AtlasProactiveMessage[];
  unreadCount: number;
  appendLive: (message: Omit<AtlasProactiveMessage, 'id'> & { id?: string }) => void;
  markRead: () => void;
}

export const useAtlasProactiveStore = create<AtlasProactiveState>()((set) => ({
  messages: [],
  unreadCount: 0,
  appendLive: (message) =>
    set((s) => ({
      messages: [
        ...s.messages,
        { id: message.id ?? `atlas_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ...message },
      ],
      unreadCount: s.unreadCount + 1,
    })),
  markRead: () => set({ unreadCount: 0 }),
}));
