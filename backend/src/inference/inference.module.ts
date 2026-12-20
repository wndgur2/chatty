import { Module } from '@nestjs/common';
import { OllamaProviderModule } from './providers/ollama/ollama-provider.module';
import { ChatGenerationService } from './tasks/chat-generation.service';
import { ProactiveEvaluatorService } from './tasks/proactive-evaluator.service';
import { ModelCatalogService } from './services/model-catalog.service';
import { ModelsController } from './controllers/models.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { CloudProviderModule } from './providers/cloud/cloud-provider.module';
import { CHAT_COMPLETION_PORT } from './ports/chat-completion.port';
import { RoutedChatCompletion } from './services/routed-chat-completion';
import { PaidModelUsageService } from './services/paid-model-usage.service';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [
    OllamaProviderModule,
    CloudProviderModule,
    PrismaModule,
    BillingModule,
  ],
  controllers: [ModelsController],
  providers: [
    ChatGenerationService,
    ProactiveEvaluatorService,
    ModelCatalogService,
    PaidModelUsageService,
    RoutedChatCompletion,
    { provide: CHAT_COMPLETION_PORT, useExisting: RoutedChatCompletion },
  ],
  exports: [
    CHAT_COMPLETION_PORT,
    ChatGenerationService,
    ModelCatalogService,
    ProactiveEvaluatorService,
    OllamaProviderModule,
  ],
})
export class InferenceModule {}
