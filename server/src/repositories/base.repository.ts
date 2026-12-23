import prisma from '../lib/db.js';

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/**
 * Generic BaseRepository wrapping Prisma CRUD + pagination per spec §5.
 * Extended by per-entity repositories.
 */
export abstract class BaseRepository<
  T,
  CreateInput,
  UpdateInput,
  WhereInput,
  SelectInput = any,
> {
  // `delegate` is the Prisma model delegate (e.g., `prisma.case`)
  constructor(protected readonly delegate: any) {}

  async findById(id: string, select?: SelectInput): Promise<T | null> {
    return this.delegate.findUnique({ where: { id }, select });
  }

  async findMany(args?: {
    where?: WhereInput;
    skip?: number;
    take?: number;
    orderBy?: any;
    select?: SelectInput;
  }): Promise<T[]> {
    return this.delegate.findMany(args);
  }

  async findPaginated(
    where: WhereInput,
    page: number = 1,
    pageSize: number = 10,
    orderBy?: any,
    select?: SelectInput,
  ): Promise<PaginatedResult<T>> {
    const skip = Math.max(0, (page - 1) * pageSize);
    const take = Math.max(1, pageSize);

    const [data, total] = await prisma.$transaction([
      this.delegate.findMany({ where, skip, take, orderBy, select }),
      this.delegate.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      pageSize: take,
      totalPages: Math.ceil(total / take),
    };
  }

  async create(data: CreateInput, select?: SelectInput): Promise<T> {
    return this.delegate.create({ data, select });
  }

  async update(id: string, data: UpdateInput, select?: SelectInput): Promise<T> {
    return this.delegate.update({ where: { id }, data, select });
  }

  async delete(id: string): Promise<T> {
    return this.delegate.delete({ where: { id } });
  }
}
