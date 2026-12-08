import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Patch, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentEnrolment } from '../../common/decorators/current-enrolment.decorator';
import { StudentEnrolledRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { CreateReviewDto, MyReviewDto, MyReviewStateDto, UpdateReviewDto } from './dto/review.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('Student: reviews')
@ApiParam({ name: 'courseId', type: String })
@Controller('student/courses/:courseId/review')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @StudentEnrolledRoute('course', 'courseId', Permission.ReviewCreate)
  @ApiOperation({ summary: 'My review of this course, and whether I can write one' })
  @ApiOkResponse({ type: MyReviewStateDto })
  getMine(@CurrentEnrolment() enrolment: EnrolmentContext): Promise<MyReviewStateDto> {
    return this.reviews.getMine(enrolment);
  }

  @Post()
  @StudentEnrolledRoute('course', 'courseId', Permission.ReviewCreate)
  @ApiOperation({ summary: 'Rate the course, 1-5 stars with an optional comment (S-RAT-01/02)' })
  @ApiCreatedResponse({ type: MyReviewDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'REVIEW_ALREADY_EXISTS' })
  create(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Body() dto: CreateReviewDto,
  ): Promise<MyReviewDto> {
    return this.reviews.create(enrolment, dto);
  }

  @Patch()
  @StudentEnrolledRoute('course', 'courseId', Permission.ReviewUpdateOwn)
  @ApiOperation({ summary: 'Edit my review (S-RAT-03)' })
  @ApiOkResponse({ type: MyReviewDto })
  update(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Body() dto: UpdateReviewDto,
  ): Promise<MyReviewDto> {
    return this.reviews.update(enrolment, dto);
  }

  @Delete()
  @StudentEnrolledRoute('course', 'courseId', Permission.ReviewDeleteOwn)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete my review (S-RAT-03)' })
  @ApiNoContentResponse()
  remove(@CurrentEnrolment() enrolment: EnrolmentContext): Promise<void> {
    return this.reviews.remove(enrolment);
  }
}
