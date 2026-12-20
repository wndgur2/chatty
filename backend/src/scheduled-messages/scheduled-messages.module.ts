import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MessagesModule } from '../messages/messages.module';
import { ScheduledMessagesController } from './controllers/scheduled-messages.controller';
import { ScheduledMessagesService } from './services/scheduled-messages.service';

@Module({
  imports: [PrismaModule, MessagesModule],
  controllers: [ScheduledMessagesController],
  providers: [ScheduledMessagesService],
})
export class ScheduledMessagesModule {}
