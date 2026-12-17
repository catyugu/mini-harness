// @ts-check
/** @import { TransferRequest, TransferUpdate } from '../client.ts' */
self.addEventListener(
  'message',
  /** @param {MessageEvent<TransferRequest>} event */
  ({ data }) => {
    /** @param {TransferUpdate} update */
    const send = (update) => self.postMessage(update);
    const { url, headers, file } = data;
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.responseType = 'json';
    for (const [name, value] of headers) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => send({ type: 'progress', sent: event.loaded });
    request.onerror = () => send({ type: 'failed', error: 'Upload connection closed' });
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) send({ type: 'ready' });
      else send({ type: 'failed', error: request.response?.error ?? 'HTTP ' + request.status });
    };
    request.send(file);
  },
  { once: true },
);
