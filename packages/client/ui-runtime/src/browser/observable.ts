/** A readonly source keeps its snapshot identity until its state changes. */
export interface Observable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}
