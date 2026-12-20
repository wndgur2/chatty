import { Module } from '@nestjs/common';
import { OllamaProviderModule } from './providers/ollama/ollama-provider.module';
import { ChatGenerationService } from './tasks/chat-generation.service';
import { ProactiveEvaluatorService } from './tasks/proactive-evaluator.service';
import { ModelCatalogService } from './services/model-catalog.service';
import { ModelsController } from './controllers/models.controller';

@Module({
  imports: [OllamaProviderModule],
  controllers: [ModelsController],
  providers: [
    ChatGenerationService,
    ProactiveEvaluatorService,
    ModelCatalogService,
  ],
  exports: [
    ChatGenerationService,
    ModelCatalogService,
    ProactiveEvaluatorService,
    OllamaProviderModule,
  ],
})
export class InferenceModule {}
