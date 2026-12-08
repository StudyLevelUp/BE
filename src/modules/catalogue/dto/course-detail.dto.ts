import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import {
  AlStream,
  CourseStatus,
  MediumType,
  QualificationType,
} from '../../../generated/prisma/enums';
import { PlaybackDto } from '../../media/dto/playback.dto';
import { SubjectDto, SyllabusLabelDto } from '../../subjects/dto/reference.dto';
import { TutorRefDto } from './course-card.dto';

export class OutlineLessonDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty({ description: 'Has a playable video' }) @Expose() hasVideo!: boolean;
  @ApiProperty({ description: 'Watchable without enrolling (T-STR-07)' })
  @Expose()
  isFreePreview!: boolean;
  @ApiProperty({ description: 'Locked until the student enrols (S-CRS-04)' })
  @Expose()
  isLocked!: boolean;
}

export class OutlineSubunitDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
  @ApiProperty({ type: [OutlineLessonDto] })
  @ExposeNested(() => OutlineLessonDto)
  lessons!: OutlineLessonDto[];
}

export class OutlineUnitDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusUnit!: SyllabusLabelDto | null;
  @ApiProperty({ type: [OutlineSubunitDto] })
  @ExposeNested(() => OutlineSubunitDto)
  subunits!: OutlineSubunitDto[];
}

export class CourseQuizSummaryDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ description: 'Must be passed to complete the course' })
  @Expose()
  isRequired!: boolean;
  @ApiProperty() @Expose() questionCount!: number;
  @ExposeNullableId('Set for quizzes attached to a lesson')
  lessonId!: bigint | null;
}

export class RatingBucketDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @Expose() stars!: number;
  @ApiProperty() @Expose() count!: number;
}

/** Rating summary with star breakdown (S-CRS-05). */
export class RatingSummaryDto {
  @ApiProperty({ example: 4.6 }) @Expose() average!: number;
  @ApiProperty({ example: 25 }) @Expose() count!: number;
  @ApiProperty({ type: [RatingBucketDto], description: '5 stars first' })
  @ExposeNested(() => RatingBucketDto)
  distribution!: RatingBucketDto[];
}

/** A qualification as students see it: no documents (T-QUA-06), verified badge (T-QUA-07). */
export class PublicQualificationDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: QualificationType }) @Expose() qualificationType!: QualificationType;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() institution!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() fieldOfStudy!: string | null;
  @ApiProperty() @Expose() startYear!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() endYear!: number | null;
  @ApiProperty() @Expose() isCurrentlyStudying!: boolean;
  @ApiProperty({ description: 'Checked by the team (T-QUA-07)' }) @Expose() isVerified!: boolean;
}

/** Tutor block on the course page (S-CRS-03). */
export class CourseTutorDto extends TutorRefDto {
  @ApiProperty({ nullable: true, type: String }) @Expose() bio!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() teachingExperienceYears!: number | null;
  @ApiProperty({ description: 'At least one verified qualification' })
  @Expose()
  isVerified!: boolean;
  @ApiProperty({ type: [PublicQualificationDto] })
  @ExposeNested(() => PublicQualificationDto)
  qualifications!: PublicQualificationDto[];
}

/** Course page (S-CRS-01..05, S-ENR-03). */
export class CourseDetailDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() slug!: string;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() shortDescription!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() fullDescription!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() thumbnailUrl!: string | null;
  @ApiProperty({
    enum: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED],
    description: 'UNPUBLISHED is only ever shown to students already enrolled',
  })
  @Expose()
  status!: CourseStatus;
  @ApiProperty({ type: SubjectDto }) @ExposeNested(() => SubjectDto) subject!: SubjectDto;
  @ApiProperty({ enum: MediumType }) @Expose() medium!: MediumType;
  @ApiProperty({ enum: AlStream }) @Expose() targetStream!: AlStream;
  @ApiProperty({ nullable: true, type: Number, description: 'Target exam year' })
  @Expose()
  targetExamYear!: number | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() publishedAt!: Date | null;
  @ApiProperty({ type: [String] }) @Expose() learningOutcomes!: string[];
  @ApiProperty() @Expose() lessonCount!: number;
  @ApiProperty() @Expose() totalDurationSeconds!: number;
  @ApiProperty({ type: PlaybackDto, nullable: true, description: 'Preview video (S-CRS-02)' })
  @ExposeNested(() => PlaybackDto)
  previewVideo!: PlaybackDto | null;
  @ApiProperty({ type: CourseTutorDto }) @ExposeNested(() => CourseTutorDto) tutor!: CourseTutorDto;
  @ApiProperty({ type: [OutlineUnitDto], description: 'Ready lessons only (S-CRS-04)' })
  @ExposeNested(() => OutlineUnitDto)
  outline!: OutlineUnitDto[];
  @ApiProperty({ type: [CourseQuizSummaryDto] })
  @ExposeNested(() => CourseQuizSummaryDto)
  quizzes!: CourseQuizSummaryDto[];
  @ApiProperty({ type: RatingSummaryDto })
  @ExposeNested(() => RatingSummaryDto)
  rating!: RatingSummaryDto;
  @ApiProperty({ description: 'The signed-in student is enrolled (false for visitors)' })
  @Expose()
  isEnrolled!: boolean;
}
