import { toolExecution, transcriptMessage } from '@mini-harness/conversation';
import type { SessionEntry } from '@mini-harness/sessions';

export function marked(answer: string, marker: string) {
  let fence = '';
  for (const line of answer.split(/\r?\n/)) {
    const token = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (token?.startsWith(fence) && line.trim() === token) fence = '';
    } else if (token) fence = token;
    else if (!/^(?: {4}|\t|\s*>)/.test(line) && line.trim() === marker) return true;
  }
  return false;
}

export class Guard {
  private tail = '';
  private scanned = 0;
  private call = '';
  private signature = '';
  private count = 0;
  start() {
    this.tail = '';
    this.scanned = 0;
  }
  delta(text: string) {
    this.tail = (this.tail + text).slice(-4096);
    this.scanned += text.length;
    if (this.scanned < 128) return false;
    this.scanned = 0;
    const lines = this.tail.trimEnd().split('\n');
    const last = lines.at(-1)!;
    return (
      last.length >= 80 &&
      /[\p{L}]{4}/u.test(last) &&
      !/[{}`]|^\s*(?:[|>#*~-]|\d+\.)/.test(last) &&
      lines.length >= 6 &&
      lines.slice(-6).every((line) => line === last)
    );
  }
  observe(entry: SessionEntry) {
    const message = transcriptMessage(entry)?.message;
    if (message?.role === 'user') {
      this.count = 0;
      this.start();
    }
    if (message?.role === 'assistant') {
      const calls = message.content.filter((p) => p.type === 'toolCall');
      this.call = calls.length === 1 ? JSON.stringify([calls[0]!.name, calls[0]!.arguments]) : '';
      if (!this.call || this.call.length > 2048) {
        this.count = 0;
        this.call = '';
      }
    }
    const fact = toolExecution(entry)?.fact;
    if (!fact || !this.call) return false;
    const signature = this.call + JSON.stringify([fact.state, fact.content]);
    this.call = '';
    if (signature.length > 8192) {
      this.count = 0;
      return false;
    }
    this.count = this.signature === signature ? this.count + 1 : 1;
    this.signature = signature;
    return this.count >= 6;
  }
}
