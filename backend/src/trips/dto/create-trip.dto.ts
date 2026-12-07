import {
  IsInt,
  IsOptional,
  IsString,
  IsDateString,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";

export class CreateTripDto {
  @IsString()
  @Length(1, 60)
  name!: string;

  @IsString()
  @Length(1, 80)
  destination!: string;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsOptional()
  @IsDateString()
  endDate?: string | null;

  @IsInt()
  @Min(1)
  @Max(30)
  travelers!: number;

  @IsString()
  @Length(3, 3)
  @Matches(/^[A-Z]{3}$/)
  currency!: string;
}
