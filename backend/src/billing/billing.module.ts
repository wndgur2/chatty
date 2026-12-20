import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { BillingController } from './controllers/billing.controller';
import { BillingService } from './services/billing.service';
import { CreditService } from './services/credit.service';
import { TossPaymentsClient } from './services/toss-payments.client';

@Module({
  imports: [ConfigModule, PrismaModule],
  controllers: [BillingController],
  providers: [CreditService, TossPaymentsClient, BillingService],
  exports: [CreditService],
})
export class BillingModule {}
