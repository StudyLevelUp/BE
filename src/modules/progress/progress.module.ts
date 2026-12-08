import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { CourseCompletionService } from './course-completion.service';
import { CourseStructureService } from './course-structure.service';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { NotesController } from './notes.controller';
import { NotesService } from './notes.service';
import { PlayerController } from './player.controller';
import { PlayerService } from './player.service';

/**
 * Learning progress: course player, heartbeats, completion, dashboard and
 * notes. CourseCompletionService is exported for quiz submission (Phase 4)
 * and enrolment.
 */
@Module({
  imports: [CatalogueModule],
  controllers: [DashboardController, PlayerController, NotesController],
  providers: [
    CourseStructureService,
    CourseCompletionService,
    DashboardService,
    PlayerService,
    NotesService,
  ],
  exports: [CourseStructureService, CourseCompletionService],
})
export class ProgressModule {}
