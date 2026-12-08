import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { CreateTripDto } from "./dto/create-trip.dto";
import { CreateTripItemDto } from "./dto/create-trip-item.dto";
import { UpdateTripDto } from "./dto/update-trip.dto";
import { UpdateTripItemDto } from "./dto/update-trip-item.dto";
import { TripsService } from "./trips.service";

@Controller("trips")
export class TripsController {
  constructor(private readonly trips: TripsService) {}

  @Get()
  findAll() {
    return this.trips.findAll();
  }

  @Get(":tripId")
  findOne(@Param("tripId") tripId: string) {
    return this.trips.findOne(tripId);
  }

  @Post()
  create(@Body() dto: CreateTripDto) {
    return this.trips.create(dto);
  }

  @Patch(":tripId")
  update(@Param("tripId") tripId: string, @Body() dto: UpdateTripDto) {
    return this.trips.update(tripId, dto);
  }

  @Delete(":tripId")
  remove(@Param("tripId") tripId: string) {
    return this.trips.remove(tripId);
  }

  @Post(":tripId/itinerary/draft")
  draftItinerary(@Param("tripId") tripId: string, @Body("preferences") preferences: unknown) {
    return this.trips.draftItinerary(tripId, preferences);
  }

  @Post(":tripId/itinerary/save")
  saveItinerary(@Param("tripId") tripId: string, @Body("items") items: unknown) {
    return this.trips.saveItinerary(tripId, items);
  }

  @Post(":tripId/items")
  createItem(
    @Param("tripId") tripId: string,
    @Body() dto: CreateTripItemDto,
  ) {
    return this.trips.createItem(tripId, dto);
  }

  @Patch(":tripId/items/:itemId")
  updateItem(
    @Param("tripId") tripId: string,
    @Param("itemId") itemId: string,
    @Body() dto: UpdateTripItemDto,
  ) {
    return this.trips.updateItem(tripId, itemId, dto);
  }

  @Delete(":tripId/items/:itemId")
  removeItem(
    @Param("tripId") tripId: string,
    @Param("itemId") itemId: string,
  ) {
    return this.trips.removeItem(tripId, itemId);
  }
}
