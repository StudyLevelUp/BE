import { Module } from '@nestjs/common';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';
import { CourseCardsService } from './course-cards.service';
import { CourseSearchIndexService } from './course-search-index.service';

@Module({
  controllers: [CatalogueController],
  providers: [CatalogueService, CourseCardsService, CourseSearchIndexService],
  exports: [CourseCardsService, CatalogueService, CourseSearchIndexService],
})
export class CatalogueModule {}
