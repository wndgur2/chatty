import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import {
  isUserPrincipal,
  type AuthPrincipal,
} from '../../auth/types/auth-principal.type';
import { ConfirmPaymentDto, CreateOrderDto } from '../dto/billing.dto';
import { BillingService } from '../services/billing.service';

function userIdOf(principal: AuthPrincipal): bigint {
  if (!isUserPrincipal(principal))
    throw new ForbiddenException('Sign in to use credits.');
  return BigInt(principal.userId);
}

@Controller('api/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  overview(@CurrentUser() user: AuthPrincipal) {
    return this.billing.overview(userIdOf(user));
  }

  @Post('orders')
  createOrder(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateOrderDto) {
    return this.billing.createOrder(userIdOf(user), dto.packId);
  }

  @Post('confirm')
  @HttpCode(200)
  confirm(@CurrentUser() user: AuthPrincipal, @Body() dto: ConfirmPaymentDto) {
    return this.billing.confirm(userIdOf(user), dto);
  }
}
