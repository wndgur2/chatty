import { Type } from 'class-transformer';
import { IsInt, IsString, Matches, MaxLength, Min } from 'class-validator';

export class CreateOrderDto {
  @IsString()
  @MaxLength(32)
  packId!: string;
}

export class ConfirmPaymentDto {
  @IsString()
  @MaxLength(200)
  paymentKey!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_=-]{6,64}$/)
  orderId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  amount!: number;
}
