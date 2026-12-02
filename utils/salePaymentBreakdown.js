'use strict';

const {
  normalizePaymentAllocations,
  parsePaymentDetails,
} = require('./posShiftAggregation');

const toCents = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? Math.round((amount + Number.EPSILON) * 100)
    : 0;
};

const fromCents = (value) => Number((value / 100).toFixed(2));

const calculatePaymentRoundOff = (
  totalAmount,
  returnCreditAmount = 0,
  loyaltyRedemptionAmount = 0,
  enabled = true,
) => {
  if (!enabled) return 0;
  const dueCents = Math.max(
    0,
    toCents(totalAmount) -
      toCents(returnCreditAmount) -
      toCents(loyaltyRedemptionAmount),
  );
  return fromCents(Math.round(dueCents / 100) * 100 - dueCents);
};

const buildSalePaymentBreakdown = (sale, loyaltyRedemption = null) => {
  const details = parsePaymentDetails(sale.paymentDetails);
  const storedLoyaltyAmount = Number(
    loyaltyRedemption?.rewardValue ??
      details?.loyaltyRedemptionAmount ??
      0,
  );
  const returnCreditAmount = Math.max(
    0,
    Number(sale.returnCreditAmount ?? details?.returnCredit?.amount ?? 0),
  );
  const loyaltyRedemptionAmount = Math.max(0, storedLoyaltyAmount);
  const totalAmount = Math.max(0, Number(sale.totalAmount || 0));
  const savedPaymentRoundOff = Number(details?.paymentRoundOff || 0);
  const paymentRoundOff = Number.isFinite(savedPaymentRoundOff)
    ? savedPaymentRoundOff
    : 0;
  const finalPayableAmount = fromCents(
    Math.max(
      0,
      toCents(totalAmount) -
        toCents(returnCreditAmount) -
        toCents(loyaltyRedemptionAmount) +
        Math.round(paymentRoundOff * 100),
    ),
  );
  const paymentAllocations = normalizePaymentAllocations({
    paymentDetails: sale.paymentDetails,
    paymentMethod: sale.paymentMethod || details?.paymentMethod,
    totalAmount,
    returnCreditAmount,
    loyaltyRedemptionAmount,
    paymentRoundOff,
  });
  const tenderPaidAmount = fromCents(
    Object.values(paymentAllocations).reduce(
      (total, amount) => total + toCents(amount),
      0,
    ),
  );

  return {
    originalTotalAmount: fromCents(toCents(totalAmount)),
    returnCreditAmount: fromCents(toCents(returnCreditAmount)),
    loyaltyRedemptionAmount: fromCents(toCents(loyaltyRedemptionAmount)),
    loyaltyPointsRedeemed: Number(
      loyaltyRedemption?.pointsRedeemed ??
        details?.loyaltyPointsRedeemed ??
        0,
    ),
    loyaltyPointsAlreadyRestored: Number(
      loyaltyRedemption?.pointsReversed || 0,
    ),
    paymentRoundOff: fromCents(Math.round(paymentRoundOff * 100)),
    finalPayableAmount,
    tenderPaidAmount,
    paymentAllocations,
    returnCredit: details?.returnCredit || null,
  };
};

module.exports = {
  buildSalePaymentBreakdown,
  calculatePaymentRoundOff,
  fromCents,
  toCents,
};
