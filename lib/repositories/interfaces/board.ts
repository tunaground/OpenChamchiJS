export interface BoardData {
  id: string;
  name: string;
  defaultUsername: string;
  deleted: boolean;
  maxResponsesPerThread: number;
  blockForeignIp: boolean;
  blockIpRanges: boolean;
  verifiedOnly: boolean;
  writeLocked: boolean;
  responsesPerPage: number;
  showUserCount: boolean;
  threadsPerPage: number;
  uploadMaxSize: number;
  uploadMimeTypes: string;
  threadCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateBoardInput {
  id: string;
  name: string;
  defaultUsername: string;
  maxResponsesPerThread?: number;
  blockForeignIp?: boolean;
  blockIpRanges?: boolean;
  verifiedOnly?: boolean;
  writeLocked?: boolean;
  responsesPerPage?: number;
  showUserCount?: boolean;
  threadsPerPage?: number;
  uploadMaxSize?: number;
  uploadMimeTypes?: string;
}

export interface UpdateBoardInput {
  name?: string;
  defaultUsername?: string;
  deleted?: boolean;
  maxResponsesPerThread?: number;
  blockForeignIp?: boolean;
  blockIpRanges?: boolean;
  verifiedOnly?: boolean;
  writeLocked?: boolean;
  responsesPerPage?: number;
  showUserCount?: boolean;
  threadsPerPage?: number;
  uploadMaxSize?: number;
  uploadMimeTypes?: string;
}

export interface ConfigBoardInput {
  defaultUsername?: string;
  maxResponsesPerThread?: number;
  blockForeignIp?: boolean;
  blockIpRanges?: boolean;
  verifiedOnly?: boolean;
  writeLocked?: boolean;
  responsesPerPage?: number;
  showUserCount?: boolean;
  threadsPerPage?: number;
}

export type BoardWithThreadCount = BoardData;

export interface BoardRepository {
  findAll(): Promise<BoardData[]>;
  findAllWithThreadCount(): Promise<BoardWithThreadCount[]>;
  findById(id: string): Promise<BoardData | null>;
  create(data: CreateBoardInput): Promise<BoardData>;
  update(id: string, data: UpdateBoardInput): Promise<BoardData>;
  updateConfig(id: string, data: ConfigBoardInput): Promise<BoardData>;
}
