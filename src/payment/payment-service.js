  async inquire({ billerCode, fields }) {
    if (!await this.checkBiller(billerCode)) {
      throw new WalletError('UNKNOWN_BILLER', 'Biller unavailable');
    }

    let result;
    try {
      result = await this.billers
        .get(String(billerCode).toLowerCase())
        .inquire(fields);
    } catch (err) {
      result = { status: 'UNKNOWN' };
    }

    if (!result || !Number.isSafeInteger(result.amountCents)) {
      throw new WalletError(
        'BILLER_UNAVAILABLE',
        'The bill could not be fetched from the biller now',
        { billerCode }
      );
    }

    const quote = this.fees.calculate({
      billerCode,
      amount: formatCents(result.amountCents),
      at: this.clock()
    });

    return {
      billerCode,
      amount: quote.amount,
      fee: quote.fee,
      total: quote.total
    };
  }