export type ChunkType = "text" | "table";

export interface ParsedBlock {
  type: ChunkType;
  pageNumber: number | null;
  sectionTitle: string | null;
  content: string;
}

export interface ChunkInput {
  chunkIndex: number;
  pageNumber: number | null;
  chunkType: ChunkType;
  sectionTitle: string | null;
  content: string;
  tokenCount: number;
}
