import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '../prisma/prisma.module';
import { ChatroomConnectorsController } from './controllers/chatroom-connectors.controller';
import { ConnectorOAuthController } from './controllers/connector-oauth.controller';
import { ConnectorsController } from './controllers/connectors.controller';
import { ConnectorsRepository } from './repositories/connectors.repository';
import { ConnectorCryptoService } from './services/connector-crypto.service';
import { ConnectorOAuthService } from './services/connector-oauth.service';
import { ConnectorToolRunnerService } from './services/connector-tool-runner.service';
import { ConnectorsService } from './services/connectors.service';

@Module({
  imports: [ConfigModule, PrismaModule],
  controllers: [
    ConnectorOAuthController,
    ConnectorsController,
    ChatroomConnectorsController,
  ],
  providers: [
    ConnectorsRepository,
    ConnectorCryptoService,
    ConnectorOAuthService,
    ConnectorsService,
    ConnectorToolRunnerService,
  ],
  exports: [ConnectorToolRunnerService],
})
export class ConnectorsModule {}
