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
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { Public } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  AdminRoute,
  StudentRoute,
  TutorCourseRoute,
  TutorRoute,
} from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ApiPageResponse, type PageDto, PageQueryDto } from '../../common/dto/pagination.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { CoursePricingService } from './course-pricing.service';
import {
  BackofficeOrderDto,
  CourseDiscountDto,
  CoursePricingDto,
  CreateCourseDiscountDto,
  CreatePromoCodeDto,
  CreateRefundDto,
  EarningsQueryDto,
  OrderDto,
  OrderListQueryDto,
  OrderQuoteDto,
  OrderRequestDto,
  PromoCodeDto,
  PromoCodeQueryDto,
  PublicCoursePricingDto,
  RecordPaymentDto,
  SetCoursePriceDto,
  TutorEarningsDto,
  UpdateCourseDiscountDto,
  UpdatePromoCodeDto,
} from './dto/pricing.dto';
import { EarningsService } from './earnings.service';
import { OrdersService } from './orders.service';
import { PricingAdminService } from './pricing-admin.service';

/** Tutors set the list price of their courses and see their income. */
@ApiTags('Tutor: pricing and earnings')
@Controller('tutor')
export class TutorPricingController {
  constructor(
    private readonly pricing: CoursePricingService,
    private readonly earnings: EarningsService,
  ) {}

  @Get('courses/:courseId/pricing')
  @TutorCourseRoute({ permissions: [Permission.CourseReadOwn] })
  @ApiOperation({ summary: 'Current price, sales by the team, and price history' })
  @ApiOkResponse({ type: CoursePricingDto })
  getPricing(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<CoursePricingDto> {
    return this.pricing.tutorPricing(courseId);
  }

  @Put('courses/:courseId/price')
  @TutorCourseRoute({ permissions: [Permission.CoursePriceManageOwn] })
  @ApiOperation({
    summary: 'Set the list price (LKR) from now on',
    description:
      'Allowed in any course status. 0 makes the course free. Orders already placed keep their price.',
  })
  @ApiOkResponse({ type: CoursePricingDto })
  setPrice(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: SetCoursePriceDto,
  ): Promise<CoursePricingDto> {
    return this.pricing.setPrice(courseId, dto.amount);
  }

  @Get('earnings')
  @TutorRoute(Permission.EarningsReadOwn)
  @ApiOperation({
    summary: 'Income: this month, this year, monthly chart, per course',
    description:
      'Paid orders only (refunded orders excluded), after discounts, by Sri Lankan calendar month.',
  })
  @ApiOkResponse({ type: TutorEarningsDto })
  getEarnings(
    @CurrentUser('id') tutorId: bigint,
    @Query() query: EarningsQueryDto,
  ): Promise<TutorEarningsDto> {
    return this.earnings.summary(tutorId, query.year);
  }
}

@ApiTags('Public: catalogue')
@Controller('public')
export class PublicPricingController {
  constructor(private readonly pricing: CoursePricingService) {}

  @Get('courses/:courseId/pricing')
  @Public()
  @ApiOperation({ summary: 'Price of a published course, with the running sale' })
  @ApiOkResponse({ type: PublicCoursePricingDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  getPricing(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
  ): Promise<PublicCoursePricingDto> {
    return this.pricing.publicPricing(courseId);
  }
}

@ApiTags('Student: orders')
@Controller('student/orders')
export class StudentOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('quote')
  @StudentRoute(Permission.OrderCreate)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Price courses with sales and an optional promo code (nothing saved)' })
  @ApiOkResponse({ type: OrderQuoteDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'COURSE_ALREADY_OWNED, COURSE_IS_FREE',
  })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'PROMO_CODE_INVALID, PROMO_CODE_EXHAUSTED, PROMO_CODE_NOT_APPLICABLE',
  })
  quote(
    @CurrentUser('id') studentId: bigint,
    @Body() dto: OrderRequestDto,
  ): Promise<OrderQuoteDto> {
    return this.orders.quote(studentId, dto);
  }

  @Post()
  @StudentRoute(Permission.OrderCreate)
  @ApiOperation({
    summary: 'Place an order',
    description:
      'The order is PENDING for 30 minutes until paid. A total of 0 is paid at once and enrols the student.',
  })
  @ApiCreatedResponse({ type: OrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  create(@CurrentUser('id') studentId: bigint, @Body() dto: OrderRequestDto): Promise<OrderDto> {
    return this.orders.create(studentId, dto);
  }

  @Get()
  @StudentRoute(Permission.OrderReadOwn)
  @ApiOperation({ summary: 'My orders, newest first' })
  @ApiPageResponse(OrderDto)
  list(
    @CurrentUser('id') studentId: bigint,
    @Query() query: PageQueryDto,
  ): Promise<PageDto<OrderDto>> {
    return this.orders.listMine(studentId, query);
  }

  @Get(':orderId')
  @StudentRoute(Permission.OrderReadOwn)
  @ApiOperation({ summary: 'One of my orders' })
  @ApiOkResponse({ type: OrderDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  get(
    @CurrentUser('id') studentId: bigint,
    @Param('orderId', ParseBigIntIdPipe) orderId: bigint,
  ): Promise<OrderDto> {
    return this.orders.getMine(studentId, orderId);
  }

  @Post(':orderId/cancel')
  @StudentRoute(Permission.OrderCreate)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an unpaid order' })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'ORDER_NOT_CANCELLABLE' })
  cancel(
    @CurrentUser('id') studentId: bigint,
    @Param('orderId', ParseBigIntIdPipe) orderId: bigint,
  ): Promise<OrderDto> {
    return this.orders.cancelMine(studentId, orderId);
  }
}

/** §8.6: sales on courses and promo codes are decided by the team. */
@ApiTags('Back office: pricing')
@Controller('backoffice')
export class BackofficePricingController {
  constructor(private readonly admin: PricingAdminService) {}

  @Get('courses/:courseId/discounts')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({ summary: 'Sales of a course, newest first' })
  @ApiOkResponse({ type: [CourseDiscountDto] })
  listDiscounts(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
  ): Promise<CourseDiscountDto[]> {
    return this.admin.listDiscounts(courseId);
  }

  @Post('courses/:courseId/discounts')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({ summary: 'Put a course on sale for a period' })
  @ApiCreatedResponse({ type: CourseDiscountDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'PERIOD_OVERLAP' })
  createDiscount(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: CreateCourseDiscountDto,
  ): Promise<CourseDiscountDto> {
    return this.admin.createDiscount(courseId, dto);
  }

  @Patch('discounts/:discountId')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({ summary: 'Change a sale' })
  @ApiOkResponse({ type: CourseDiscountDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'PERIOD_OVERLAP' })
  updateDiscount(
    @Param('discountId', ParseBigIntIdPipe) discountId: bigint,
    @Body() dto: UpdateCourseDiscountDto,
  ): Promise<CourseDiscountDto> {
    return this.admin.updateDiscount(discountId, dto);
  }

  @Delete('discounts/:discountId')
  @AdminRoute(Permission.PricingManage)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a sale',
    description: 'A sale that orders already used is ended now instead.',
  })
  @ApiNoContentResponse()
  removeDiscount(@Param('discountId', ParseBigIntIdPipe) discountId: bigint): Promise<void> {
    return this.admin.removeDiscount(discountId);
  }

  @Get('promo-codes')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({ summary: 'Promo codes, newest first' })
  @ApiPageResponse(PromoCodeDto)
  listPromoCodes(@Query() query: PromoCodeQueryDto): Promise<PageDto<PromoCodeDto>> {
    return this.admin.listPromoCodes(query);
  }

  @Post('promo-codes')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({
    summary: 'Create a promo code',
    description:
      'Platform-wide, or limited to one tutor (`tutorId`); for all courses or selected ones.',
  })
  @ApiCreatedResponse({ type: PromoCodeDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'The code is taken' })
  createPromoCode(@Body() dto: CreatePromoCodeDto): Promise<PromoCodeDto> {
    return this.admin.createPromoCode(dto);
  }

  @Get('promo-codes/:promoCodeId')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({ summary: 'A promo code' })
  @ApiOkResponse({ type: PromoCodeDto })
  getPromoCode(
    @Param('promoCodeId', ParseBigIntIdPipe) promoCodeId: bigint,
  ): Promise<PromoCodeDto> {
    return this.admin.getPromoCode(promoCodeId);
  }

  @Patch('promo-codes/:promoCodeId')
  @AdminRoute(Permission.PricingManage)
  @ApiOperation({ summary: 'Change or (de)activate a promo code' })
  @ApiOkResponse({ type: PromoCodeDto })
  updatePromoCode(
    @Param('promoCodeId', ParseBigIntIdPipe) promoCodeId: bigint,
    @Body() dto: UpdatePromoCodeDto,
  ): Promise<PromoCodeDto> {
    return this.admin.updatePromoCode(promoCodeId, dto);
  }

  @Delete('promo-codes/:promoCodeId')
  @AdminRoute(Permission.PricingManage)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a promo code no order has used' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'PROMO_CODE_IN_USE' })
  removePromoCode(@Param('promoCodeId', ParseBigIntIdPipe) promoCodeId: bigint): Promise<void> {
    return this.admin.removePromoCode(promoCodeId);
  }
}

/** §8.6: orders, manually confirmed payments and refunds. */
@ApiTags('Back office: orders')
@Controller('backoffice')
export class BackofficeOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get('orders')
  @AdminRoute(Permission.OrderManage)
  @ApiOperation({ summary: 'Orders, newest first, filterable by status' })
  @ApiPageResponse(BackofficeOrderDto)
  list(@Query() query: OrderListQueryDto): Promise<PageDto<BackofficeOrderDto>> {
    return this.orders.adminList(query);
  }

  @Get('orders/:orderId')
  @AdminRoute(Permission.OrderManage)
  @ApiOperation({ summary: 'An order with its payments and refunds' })
  @ApiOkResponse({ type: BackofficeOrderDto })
  get(@Param('orderId', ParseBigIntIdPipe) orderId: bigint): Promise<BackofficeOrderDto> {
    return this.orders.adminGet(orderId);
  }

  @Post('orders/:orderId/payments')
  @AdminRoute(Permission.OrderManage)
  @ApiOperation({
    summary: 'Record a payment received (bank transfer, cash, ...)',
    description:
      'The amount must equal the order total. The order is paid and the student enrolled.',
  })
  @ApiCreatedResponse({ type: BackofficeOrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'ORDER_NOT_PAYABLE' })
  @ApiUnprocessableEntityResponse({
    type: ErrorResponseDto,
    description: 'PAYMENT_AMOUNT_MISMATCH',
  })
  recordPayment(
    @Param('orderId', ParseBigIntIdPipe) orderId: bigint,
    @Body() dto: RecordPaymentDto,
  ): Promise<BackofficeOrderDto> {
    return this.orders.recordPayment(orderId, dto);
  }

  @Post('payments/:paymentId/refunds')
  @AdminRoute(Permission.OrderManage)
  @ApiOperation({
    summary: 'Refund all or part of a payment',
    description: 'A full refund makes the order REFUNDED and removes the student’s access.',
  })
  @ApiCreatedResponse({ type: BackofficeOrderDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'REFUND_NOT_ALLOWED' })
  refund(
    @CurrentUser('id') adminId: bigint,
    @Param('paymentId', ParseBigIntIdPipe) paymentId: bigint,
    @Body() dto: CreateRefundDto,
  ): Promise<BackofficeOrderDto> {
    return this.orders.refund(adminId, paymentId, dto);
  }
}
