export interface UserData {
  id: string;
}

export type UserSearch = { id: string } | { emailHash: string };

export interface UserWithRoles extends UserData {
  roles: string[];
}

export interface FindAllWithCountResult {
  data: UserWithRoles[];
  total: number;
}

export interface UserRepository {
  findAll(options?: {
    limit?: number;
    offset?: number;
    search?: UserSearch;
  }): Promise<UserWithRoles[]>;
  findAllWithCount(options?: {
    limit?: number;
    offset?: number;
    search?: UserSearch;
  }): Promise<FindAllWithCountResult>;
  findById(id: string): Promise<UserWithRoles | null>;
  count(search?: UserSearch): Promise<number>;
  setRoles(userId: string, roles: string[]): Promise<void>;
  delete(id: string): Promise<void>;
}
