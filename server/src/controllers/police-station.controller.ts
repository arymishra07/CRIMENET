import { parsePagination } from '../validations/pagination.validation.js';
import type { Request, Response } from 'express';
import { policeStationRepository } from '../repositories/police-station.repository.js';
import { createPoliceStationBodySchema, updatePoliceStationBodySchema } from '../validations/police-station.validation.js';
import { AppResponse } from '../types/app-response.js';
import { AppError } from '../types/app-error.js';

export async function createPoliceStation(req: Request, res: Response): Promise<void> {
  const body = createPoliceStationBodySchema.parse(req.body);
  const newStation = await policeStationRepository.create(body);
  AppResponse.created(res, 'Police station created successfully.', newStation);
}

export async function getPoliceStations(req: Request, res: Response): Promise<void> {
  const { page, pageSize } = parsePagination(req.query);
  
  const result = await policeStationRepository.findPaginated({}, page, pageSize);
  AppResponse.ok(res, 'Police stations fetched successfully.', result);
}

export async function getPoliceStation(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const station = await policeStationRepository.findById(id);
  
  if (!station) {
    throw AppError.notFound(404, `Police station with id ${id} not found.`);
  }
  
  AppResponse.ok(res, 'Police station fetched successfully.', station);
}

export async function updatePoliceStation(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  const body = updatePoliceStationBodySchema.parse(req.body);
  
  const existingStation = await policeStationRepository.findById(id);
  if (!existingStation) {
    throw AppError.notFound(404, `Police station with id ${id} not found.`);
  }

  const updatedStation = await policeStationRepository.update(id, body);
  AppResponse.ok(res, 'Police station updated successfully.', updatedStation);
}

export async function deletePoliceStation(req: Request, res: Response): Promise<void> {
  const id = req.params.id as string;
  
  const existingStation = await policeStationRepository.findById(id);
  if (!existingStation) {
    throw AppError.notFound(404, `Police station with id ${id} not found.`);
  }

  await policeStationRepository.delete(id);
  AppResponse.noContent(res, 'Police station deleted successfully.');
}

