// The named parts of a brief, with no state and no imports, so a brief file can use it. keeper(sink)(name, text, how?) pushes
// { kind: 'brief', name, text, how } into the sink when there is one and text is not empty, and returns text, so it wraps a
// piece of a brief in place and the brief's own text does not change. how is typed unless said. relay/seat-receipt.ts turns a
// sink into receipt parts (relay/receipt.ts).
type Piece = { kind: string; name: string; text: string; how: string };

const keeper = (sink?: Piece[]) => (name: string, text: string, how = 'typed') => { if (sink && text) sink.push({ kind: 'brief', name, text, how }); return text; };

export type { Piece };
export { keeper };
