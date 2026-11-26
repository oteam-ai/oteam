import { BadRequestException } from '@nestjs/common';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class SetUsageQuotaDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  maxTokens!: number | null;
}

export function validateQuotaInput(value: number | null): void {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647)) {
    throw new BadRequestException('invalid token quota');
  }
}
