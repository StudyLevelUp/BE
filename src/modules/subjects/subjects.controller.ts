import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import {
  DistrictDto,
  SchoolDto,
  SchoolSearchQueryDto,
  SubjectDto,
  SyllabusUnitDto,
} from './dto/reference.dto';
import { SubjectsService } from './subjects.service';

@ApiTags('Public: reference data')
@Public()
@Controller('public')
export class SubjectsController {
  constructor(private readonly subjects: SubjectsService) {}

  @Get('subjects')
  @ApiOperation({ summary: 'Active subjects for the catalogue filter (S-CAT-02)' })
  @ApiOkResponse({ type: [SubjectDto] })
  listSubjects(): Promise<SubjectDto[]> {
    return this.subjects.listSubjects();
  }

  @Get('subjects/:subjectId/syllabus')
  @ApiOperation({
    summary: 'National syllabus units and subunits of a subject (S-PLY-03, T-STR-05)',
  })
  @ApiOkResponse({ type: [SyllabusUnitDto] })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  getSyllabus(@Param('subjectId', ParseIntIdPipe) subjectId: number): Promise<SyllabusUnitDto[]> {
    return this.subjects.getSyllabus(subjectId);
  }

  @Get('districts')
  @ApiOperation({
    summary: 'Districts for the registration and profile forms (S-AUTH-01, S-PRO-02)',
  })
  @ApiOkResponse({ type: [DistrictDto] })
  listDistricts(): Promise<DistrictDto[]> {
    return this.subjects.listDistricts();
  }

  @Get('schools')
  @ApiOperation({ summary: 'School name suggestions in a district (S-AUTH-01, S-PRO-02)' })
  @ApiOkResponse({ type: [SchoolDto] })
  searchSchools(@Query() query: SchoolSearchQueryDto): Promise<SchoolDto[]> {
    return this.subjects.searchSchools(query);
  }
}
