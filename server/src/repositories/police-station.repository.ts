import prisma from '../lib/db.js';
import { BaseRepository } from './base.repository.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PoliceStation } from '../validations/police-station.validation.js';

class PoliceStationRepository extends BaseRepository<
  PoliceStation,
  Prisma.PoliceStationCreateInput | Prisma.PoliceStationUncheckedCreateInput,
  Prisma.PoliceStationUpdateInput | Prisma.PoliceStationUncheckedUpdateInput,
  Prisma.PoliceStationWhereInput,
  Prisma.PoliceStationSelect
> {
  constructor() {
    super(prisma.policeStation);
  }
}

export const policeStationRepository = new PoliceStationRepository();
