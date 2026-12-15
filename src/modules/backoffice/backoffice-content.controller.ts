import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { ParseIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { BackofficeContentService } from './backoffice-content.service';
import {
  BackofficeComingSoonDto,
  BackofficeQuoteDto,
  CreateComingSoonDto,
  CreateQuoteDto,
  UpdateComingSoonDto,
  UpdateQuoteDto,
} from './dto/backoffice-content.dto';

/**
 * What students see around the catalogue that no tutor owns: the "Coming
 * soon" row (S-CAT-05) and motivational quotes (S-CAT-06).
 */
@ApiTags('Back office: content')
@Controller('backoffice')
export class BackofficeContentController {
  constructor(private readonly content: BackofficeContentService) {}

  @Get('coming-soon')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: '"Coming soon" items in display order, hidden ones included' })
  @ApiOkResponse({ type: [BackofficeComingSoonDto] })
  comingSoon(): Promise<BackofficeComingSoonDto[]> {
    return this.content.comingSoon();
  }

  @Post('coming-soon')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Add a "Coming soon" item (goes last)' })
  @ApiCreatedResponse({ type: BackofficeComingSoonDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_FAILED' })
  createComingSoon(
    @CurrentUser('id') adminId: bigint,
    @Body() dto: CreateComingSoonDto,
  ): Promise<BackofficeComingSoonDto> {
    return this.content.createComingSoon(adminId, dto);
  }

  @Put('coming-soon/order')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Reorder "Coming soon" items (every id, new order)' })
  @ApiOkResponse({ type: [BackofficeComingSoonDto] })
  reorderComingSoon(@Body() dto: ReorderDto): Promise<BackofficeComingSoonDto[]> {
    return this.content.reorderComingSoon(dto);
  }

  @Patch('coming-soon/:itemId')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Edit, show or hide a "Coming soon" item' })
  @ApiOkResponse({ type: BackofficeComingSoonDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'RESOURCE_NOT_FOUND' })
  updateComingSoon(
    @CurrentUser('id') adminId: bigint,
    @Param('itemId', ParseIntIdPipe) itemId: number,
    @Body() dto: UpdateComingSoonDto,
  ): Promise<BackofficeComingSoonDto> {
    return this.content.updateComingSoon(adminId, itemId, dto);
  }

  @Delete('coming-soon/:itemId')
  @AdminRoute(Permission.ContentManage)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a "Coming soon" item' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'RESOURCE_NOT_FOUND' })
  deleteComingSoon(
    @CurrentUser('id') adminId: bigint,
    @Param('itemId', ParseIntIdPipe) itemId: number,
  ): Promise<void> {
    return this.content.deleteComingSoon(adminId, itemId);
  }

  @Get('quotes')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Motivational quotes in display order, hidden ones included' })
  @ApiOkResponse({ type: [BackofficeQuoteDto] })
  quotes(): Promise<BackofficeQuoteDto[]> {
    return this.content.quotes();
  }

  @Post('quotes')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Add a motivational quote (goes last)' })
  @ApiCreatedResponse({ type: BackofficeQuoteDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'VALIDATION_FAILED' })
  createQuote(
    @CurrentUser('id') adminId: bigint,
    @Body() dto: CreateQuoteDto,
  ): Promise<BackofficeQuoteDto> {
    return this.content.createQuote(adminId, dto);
  }

  @Put('quotes/order')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Reorder motivational quotes (every id, new order)' })
  @ApiOkResponse({ type: [BackofficeQuoteDto] })
  reorderQuotes(@Body() dto: ReorderDto): Promise<BackofficeQuoteDto[]> {
    return this.content.reorderQuotes(dto);
  }

  @Patch('quotes/:quoteId')
  @AdminRoute(Permission.ContentManage)
  @ApiOperation({ summary: 'Edit, show or hide a motivational quote' })
  @ApiOkResponse({ type: BackofficeQuoteDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'RESOURCE_NOT_FOUND' })
  updateQuote(
    @CurrentUser('id') adminId: bigint,
    @Param('quoteId', ParseIntIdPipe) quoteId: number,
    @Body() dto: UpdateQuoteDto,
  ): Promise<BackofficeQuoteDto> {
    return this.content.updateQuote(adminId, quoteId, dto);
  }

  @Delete('quotes/:quoteId')
  @AdminRoute(Permission.ContentManage)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a motivational quote' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'RESOURCE_NOT_FOUND' })
  deleteQuote(
    @CurrentUser('id') adminId: bigint,
    @Param('quoteId', ParseIntIdPipe) quoteId: number,
  ): Promise<void> {
    return this.content.deleteQuote(adminId, quoteId);
  }
}
