export interface EmbeddingProvider {
  isConfigured(): boolean;
  embedTexts(texts: string[]): Promise<number[][]>;
}

export interface GroundedSourceBlock {
  sourceNumber: number;
  documentTitle: string;
  filename: string;
  versionNumber: number;
  pageNumber: number | null;
  sectionTitle: string | null;
  chunkType: "text" | "table";
  content: string;
}

export interface GroundedHistoryTurn {
  role: "user" | "assistant";
  content: string;
}

export interface GroundedAnswerResult {
  abstained: boolean;
  answer: string;
  citedSourceNumbers: number[];
}

export interface LLMProvider {
  isConfigured(): boolean;
  generateGroundedAnswer(params: {
    question: string;
    sources: GroundedSourceBlock[];
    history: GroundedHistoryTurn[];
  }): Promise<GroundedAnswerResult>;
}
