import { toolExecution } from '@mini-harness/tool-journal';
import { transcriptMessage } from '@mini-harness/session-transcript';
import type { SessionEntry } from '@mini-harness/session-log';

class Prose {
  private fence = '';
  accepts(line: string) {
    const token = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (this.fence) {
      if (token?.startsWith(this.fence) && line.trim() === token) this.fence = '';
    } else if (token) this.fence = token;
    else return !/^(?: {4}|\t|\s*>)/.test(line);
    return false;
  }
}
export function marked(answer: string, marker: string) {
  const prose = new Prose();
  return answer.split(/\r?\n/).some((line) => prose.accepts(line) && line.trim() === marker);
}

export class Guard {
  private prose = new Prose();
  private tail = '';
  private previous = '';
  private repeats = 0;
  private call = '';
  private signature = '';
  private count = 0;
  start() {
    this.prose = new Prose();
    this.previous = this.tail = '';
    this.repeats = 0;
  }
  delta(text: string) {
    const lines = (this.tail + text).split('\n');
    this.tail = lines.pop()!.slice(0, 1025);
    for (const line of lines) {
      const eligible =
        this.prose.accepts(line) &&
        line.length >= 80 &&
        line.length <= 1024 &&
        /\p{L}{4}/u.test(line) &&
        !/[{}`]|^\s*(?:[|>#*~-]|\d+\.)/.test(line);
      this.repeats = eligible && line === this.previous ? this.repeats + 1 : 0;
      this.previous = eligible ? line : '';
      if (this.repeats >= 5) return true;
    }
    return false;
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
    if (
      fact.content.length > 16 ||
      fact.content.some((part) => part.type !== 'text' || part.text.length > 4096)
    ) {
      this.count = 0;
      this.call = '';
      return false;
    }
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
