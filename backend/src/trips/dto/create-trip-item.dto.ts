import { IsEnum, IsInt, IsObject, IsOptional, IsString, Length, Max, Min } from "class-validator";
import { ITEM_TYPES, ItemType } from "../trip-item.entity";

export class CreateTripItemDto {
  @IsString()
  @Length(1, 140)
  title!: string;

  @IsEnum(ITEM_TYPES)
  type!: ItemType;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000000000)
  priceMinorUnits?: number | null;

  @IsOptional()
  @IsObject()
  details?: Record<string, string> | null;
}
