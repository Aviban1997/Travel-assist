import { randomUUID } from "node:crypto";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { CreateTripDto } from "./dto/create-trip.dto";
import { CreateTripItemDto } from "./dto/create-trip-item.dto";
import { UpdateTripDto } from "./dto/update-trip.dto";
import { UpdateTripItemDto } from "./dto/update-trip-item.dto";
import { generateItinerary, normalizeStops } from "./itinerary-ai";
import { Trip } from "./trip.entity";
import { TripItem } from "./trip-item.entity";

@Injectable()
export class TripsService {
  constructor(
    @InjectRepository(Trip) private readonly trips: Repository<Trip>,
    @InjectRepository(TripItem) private readonly items: Repository<TripItem>,
  ) {}

  findAll() {
    return this.trips.find({
      relations: { items: true },
      order: { createdAt: "DESC" },
    });
  }

  async findOne(id: string) {
    const trip = await this.trips.findOne({
      where: { id },
      relations: { items: true },
    });
    if (!trip) throw new NotFoundException("Trip not found");
    return trip;
  }

  async create(dto: CreateTripDto) {
    this.validateDates(dto.startDate, dto.endDate);
    const trip = this.trips.create({
      ...dto,
      startDate: dto.startDate || null,
      endDate: dto.endDate || null,
      id: randomUUID(),
    });
    return this.trips.save(trip);
  }

  async update(id: string, dto: UpdateTripDto) {
    const trip = await this.findOne(id);
    this.validateDates(dto.startDate ?? trip.startDate, dto.endDate ?? trip.endDate);
    Object.assign(trip, dto);
    return this.trips.save(trip);
  }

  async remove(id: string) {
    const trip = await this.findOne(id);
    await this.trips.remove(trip);
    return { deleted: true };
  }

  async draftItinerary(tripId: string, preferences: unknown) {
    const trip = await this.trips.findOneBy({ id: tripId });
    if (!trip) throw new NotFoundException("Trip not found");
    // Never send existing bookings, contacts, or payment details to Gemini.
    return generateItinerary(trip.destination, trip.startDate, trip.endDate, preferences);
  }

  async saveItinerary(tripId: string, value: unknown) {
    return this.items.manager.transaction(async manager => {
      const trip = await manager.findOne(Trip, { where: { id: tripId }, relations: { items: true } });
      if (!trip) throw new NotFoundException("Trip not found");
      const stops = normalizeStops(value, trip.startDate, trip.endDate);
      if (!Array.isArray(value) || !stops.length || stops.length !== value.length) {
        throw new BadRequestException("Some selected suggestions are invalid or outside the trip dates. Generate a new draft.");
      }
      const items: TripItem[] = [];
      for (const stop of stops) {
        const dateKey = stop.type === "transport" ? "pickupDate" : "date";
        const duplicate = [...trip.items, ...items].some(item =>
          item.type === stop.type && item.title.trim().toLowerCase() === stop.title.toLowerCase() &&
          item.details?.[dateKey] === stop.date,
        );
        if (duplicate) continue;
        const details: Record<string, string> = stop.type === "transport"
          ? { pickup: stop.from, dropoff: stop.to, pickupDate: stop.date, pickupTime: stop.time, notes: stop.notes }
          : { location: stop.location, date: stop.date, time: stop.time, notes: stop.notes };
        items.push(manager.create(TripItem, {
          id: randomUUID(), tripId, type: stop.type, title: stop.title, priceMinorUnits: null, details,
        }));
      }
      if (items.length) await manager.save(TripItem, items);
      return { added: items.length, skipped: stops.length - items.length };
    });
  }

  async createItem(tripId: string, dto: CreateTripItemDto) {
    const trip = await this.findOne(tripId);
    this.validateDetails(dto.details);
    const item = this.items.create({
      ...dto,
      id: randomUUID(),
      tripId: trip.id,
      trip,
      priceMinorUnits: dto.priceMinorUnits ?? null,
      details: dto.details ?? null,
    });
    return this.items.save(item);
  }

  async updateItem(tripId: string, itemId: string, dto: UpdateTripItemDto) {
    const item = await this.findItem(tripId, itemId);
    if (dto.details !== undefined) this.validateDetails(dto.details);
    Object.assign(item, dto);
    return this.items.save(item);
  }

  async removeItem(tripId: string, itemId: string) {
    const item = await this.findItem(tripId, itemId);
    await this.items.remove(item);
    return { deleted: true };
  }

  private async findItem(tripId: string, itemId: string) {
    const item = await this.items.findOne({ where: { id: itemId, tripId } });
    if (!item) throw new NotFoundException("Trip detail not found");
    return item;
  }

  private validateDates(startDate?: string | null, endDate?: string | null) {
    if (startDate && endDate && endDate < startDate) {
      throw new BadRequestException("Trip end date must be on or after the start date");
    }
  }

  private validateDetails(details?: Record<string, string> | null) {
    for (const key of ["url", "imageUrl"]) {
      const value = details?.[key];
      if (!value) continue;
      try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error("Unsupported protocol");
      } catch {
        throw new BadRequestException("Saved links and photo URLs must use http or https");
      }
    }
  }
}
