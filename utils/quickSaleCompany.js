'use strict';

function companyForQuickSaleRequest(req) {
  const requestedCompanyId = Number(
    req.query?.companyId || req.body?.companyId || req.user?.companyId,
  );
  if (!Number.isInteger(requestedCompanyId) || requestedCompanyId <= 0) {
    throw Object.assign(new Error('A valid company is required'), { status: 400 });
  }
  if (
    !req.isSystemAdministrator &&
    Number(req.user?.companyId) !== requestedCompanyId
  ) {
    throw Object.assign(
      new Error('Quick Sale data can only be accessed for the authenticated company'),
      { status: 403 },
    );
  }
  return requestedCompanyId;
}

module.exports = { companyForQuickSaleRequest };
