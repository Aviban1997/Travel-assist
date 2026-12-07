import { PartialType } from "@nestjs/mapped-types";
import { CreateTripItemDto } from "./create-trip-item.dto";

export class UpdateTripItemDto extends PartialType(CreateTripItemDto) {}
