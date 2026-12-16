import type { Receipt } from '../index.ts';

export interface TransferRequest {
  readonly url: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly file: File;
}

export type TransferUpdate =
  | { type: 'progress'; sent: number }
  | { type: 'ready'; receipt: Receipt }
  | { type: 'failed'; error: string };

self.addEventListener(
  'message',
  ({ data }: MessageEvent<TransferRequest>) => {
    const send = (update: TransferUpdate) => self.postMessage(update);
    const { url, headers, file } = data;
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.responseType = 'json';
    for (const [name, value] of headers) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => send({ type: 'progress', sent: event.loaded });
    request.onerror = () => send({ type: 'failed', error: 'Upload connection closed' });
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response?.receipt)
        send({ type: 'ready', receipt: request.response });
      else send({ type: 'failed', error: request.response?.error ?? 'HTTP ' + request.status });
    };
    request.send(file);
  },
  { once: true },
);
