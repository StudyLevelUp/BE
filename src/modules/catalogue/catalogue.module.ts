import { Module } from '@nestjs/common';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';
import { CourseCardsService } from './course-cards.service';

@Module({
  controllers: [CatalogueController],
  providers: [CatalogueService, CourseCardsService],
  exports: [CourseCardsService, CatalogueService],
})
export class CatalogueModule {}
