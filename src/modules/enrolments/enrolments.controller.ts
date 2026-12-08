import { Controller, Delete, HttpStatus, Param, Post, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StudentRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { EnrolmentDto } from './dto/enrolment.dto';
import { EnrolmentsService } from './enrolments.service';

@ApiTags('Student: enrolment')
@Controller('student/courses/:courseId/enrolment')
export class EnrolmentsController {
  constructor(private readonly enrolments: EnrolmentsService) {}

  @Post()
  @StudentRoute(Permission.EnrolmentCreate)
  @ApiOperation({
    summary: 'Enrol in a course (S-ENR-01..03)',
    description: 'Idempotent: 201 for a new enrolment, 200 when already (or re-)enrolled.',
  })
  @ApiCreatedResponse({ type: EnrolmentDto, description: 'Enrolled' })
  @ApiOkResponse({ type: EnrolmentDto, description: 'Already enrolled, or re-enrolled' })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'COURSE_NOT_ENROLLABLE' })
  async enrol(
    @CurrentUser('id') studentId: bigint,
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Res({ passthrough: true }) res: Response,
  ): Promise<EnrolmentDto> {
    const result = await this.enrolments.enrol(studentId, courseId);
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.enrolment;
  }

  @Delete()
  @StudentRoute(Permission.EnrolmentDeleteOwn)
  @ApiOperation({ summary: 'Unenrol from a course; progress is kept (S-ENR-04)' })
  @ApiOkResponse({ type: EnrolmentDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  unenrol(
    @CurrentUser('id') studentId: bigint,
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
  ): Promise<EnrolmentDto> {
    return this.enrolments.unenrol(studentId, courseId);
  }
}
