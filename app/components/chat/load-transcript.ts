import { atom } from 'nanostores';

type Transcript = typeof import('./Messages.client').Messages;

export const transcriptModule = atom<{ component?: Transcript; failed?: true }>({});

let pendingTranscript: Promise<Transcript> | undefined;

export function loadTranscript() {
  return (pendingTranscript ??= import('./Messages.client').then(
    ({ Messages: component }) => {
      transcriptModule.set({ component });
      return component;
    },
    (error) => {
      pendingTranscript = undefined;
      transcriptModule.set({ failed: true });
      throw error;
    },
  ));
}
