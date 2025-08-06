import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock smart contract functions and state
class MockPaymentContract {
  constructor() {
    this.reset();
  }

  reset() {
    this.contractOwner = 'SP3FBR2AGK5H9QBDH3EEN6DF8EK8JY7RX8QJ5SVTE';
    this.paymentFee = 1000; // 0.1% fee (1000 basis points)
    this.nextPaymentId = 1;
    this.contractPaused = false;
    this.currentTimestamp = 0;
    this.userBalances = new Map();
    this.userProfiles = new Map();
    this.payments = new Map();
    this.paymentRequests = new Map();
    this.txSender = null;
  }

  setTxSender(sender) {
    this.txSender = sender;
  }

  // Error constants
  get ERR_OWNER_ONLY() { return { error: 100 }; }
  get ERR_INSUFFICIENT_BALANCE() { return { error: 101 }; }
  get ERR_INVALID_AMOUNT() { return { error: 102 }; }
  get ERR_USER_NOT_FOUND() { return { error: 103 }; }
  get ERR_PAYMENT_NOT_FOUND() { return { error: 104 }; }
  get ERR_PAYMENT_ALREADY_PROCESSED() { return { error: 105 }; }
  get ERR_INVALID_RECIPIENT() { return { error: 106 }; }
  get ERR_USER_ALREADY_EXISTS() { return { error: 107 }; }
  get ERR_CONTRACT_PAUSED() { return { error: 108 }; }
  get ERR_UNAUTHORIZED() { return { error: 109 }; }
  get ERR_REQUEST_EXPIRED() { return { error: 110 }; }
  get ERR_MAX_FEE_EXCEEDED() { return { error: 111 }; }

  getTimestamp() {
    this.currentTimestamp += 1;
    return this.currentTimestamp;
  }

  calculateFee(amount) {
    return Math.floor((amount * this.paymentFee) / 100000);
  }

  // User Management Functions
  registerUser(mobileNumber, email) {
    if (this.userProfiles.has(this.txSender)) {
      return this.ERR_USER_ALREADY_EXISTS;
    }

    this.userProfiles.set(this.txSender, {
      mobileNumber,
      email,
      verified: false,
      createdAt: this.getTimestamp()
    });
    this.userBalances.set(this.txSender, 0);

    return { ok: true };
  }

  verifyUser(user) {
    if (this.txSender !== this.contractOwner) {
      return this.ERR_OWNER_ONLY;
    }

    const profile = this.userProfiles.get(user);
    if (!profile) {
      return this.ERR_USER_NOT_FOUND;
    }

    this.userProfiles.set(user, { ...profile, verified: true });
    return { ok: true };
  }

  // Balance Management Functions
  addFunds(amount) {
    if (amount <= 0) {
      return this.ERR_INVALID_AMOUNT;
    }
    if (this.contractPaused) {
      return this.ERR_CONTRACT_PAUSED;
    }

    const currentBalance = this.userBalances.get(this.txSender) || 0;
    this.userBalances.set(this.txSender, currentBalance + amount);
    return { ok: amount };
  }

  withdrawFunds(amount) {
    if (amount <= 0) {
      return this.ERR_INVALID_AMOUNT;
    }
    if (this.contractPaused) {
      return this.ERR_CONTRACT_PAUSED;
    }

    const currentBalance = this.userBalances.get(this.txSender) || 0;
    if (currentBalance < amount) {
      return this.ERR_INSUFFICIENT_BALANCE;
    }

    this.userBalances.set(this.txSender, currentBalance - amount);
    return { ok: amount };
  }

  // Payment Functions
  sendPayment(recipient, amount, description) {
    if (amount <= 0) {
      return this.ERR_INVALID_AMOUNT;
    }
    if (this.txSender === recipient) {
      return this.ERR_INVALID_RECIPIENT;
    }
    if (this.contractPaused) {
      return this.ERR_CONTRACT_PAUSED;
    }
    if (!this.userProfiles.has(recipient)) {
      return this.ERR_USER_NOT_FOUND;
    }

    const fee = this.calculateFee(amount);
    const totalDeduction = amount + fee;
    const senderBalance = this.userBalances.get(this.txSender) || 0;
    const recipientBalance = this.userBalances.get(recipient) || 0;

    if (senderBalance < totalDeduction) {
      return this.ERR_INSUFFICIENT_BALANCE;
    }

    // Update balances
    this.userBalances.set(this.txSender, senderBalance - totalDeduction);
    this.userBalances.set(recipient, recipientBalance + amount);

    // Record payment
    const paymentId = this.nextPaymentId;
    this.payments.set(paymentId, {
      sender: this.txSender,
      recipient,
      amount,
      fee,
      status: 'completed',
      paymentType: 'transfer',
      description,
      createdAt: this.getTimestamp(),
      processedAt: this.currentTimestamp
    });

    this.nextPaymentId += 1;
    return { ok: paymentId };
  }

  requestPayment(payer, amount, description, expiresInBlocks) {
    if (amount <= 0) {
      return this.ERR_INVALID_AMOUNT;
    }
    if (this.txSender === payer) {
      return this.ERR_INVALID_RECIPIENT;
    }
    if (!this.userProfiles.has(payer)) {
      return this.ERR_USER_NOT_FOUND;
    }
    if (this.contractPaused) {
      return this.ERR_CONTRACT_PAUSED;
    }

    const requestId = this.nextPaymentId;
    this.paymentRequests.set(requestId, {
      requester: this.txSender,
      payer,
      amount,
      description,
      status: 'pending',
      createdAt: this.getTimestamp(),
      expiresAt: this.currentTimestamp + expiresInBlocks
    });

    this.nextPaymentId += 1;
    return { ok: requestId };
  }

  payRequest(requestId) {
    if (this.contractPaused) {
      return this.ERR_CONTRACT_PAUSED;
    }

    const request = this.paymentRequests.get(requestId);
    if (!request) {
      return this.ERR_PAYMENT_NOT_FOUND;
    }
    if (this.txSender !== request.payer) {
      return this.ERR_UNAUTHORIZED;
    }
    if (request.status !== 'pending') {
      return this.ERR_PAYMENT_ALREADY_PROCESSED;
    }
    if (this.currentTimestamp >= request.expiresAt) {
      return this.ERR_REQUEST_EXPIRED;
    }

    const amount = request.amount;
    const fee = this.calculateFee(amount);
    const totalDeduction = amount + fee;
    const payerBalance = this.userBalances.get(this.txSender) || 0;
    const requesterBalance = this.userBalances.get(request.requester) || 0;

    if (payerBalance < totalDeduction) {
      return this.ERR_INSUFFICIENT_BALANCE;
    }

    // Update balances
    this.userBalances.set(this.txSender, payerBalance - totalDeduction);
    this.userBalances.set(request.requester, requesterBalance + amount);

    // Update request status
    this.paymentRequests.set(requestId, { ...request, status: 'completed' });

    // Record payment
    const paymentId = this.nextPaymentId;
    this.payments.set(paymentId, {
      sender: this.txSender,
      recipient: request.requester,
      amount,
      fee,
      status: 'completed',
      paymentType: 'request',
      description: request.description,
      createdAt: this.getTimestamp(),
      processedAt: this.currentTimestamp
    });

    this.nextPaymentId += 1;
    return { ok: paymentId };
  }

  // Admin Functions
  setPaymentFee(newFee) {
    if (this.txSender !== this.contractOwner) {
      return this.ERR_OWNER_ONLY;
    }
    if (newFee > 10000) { // Max 10% fee
      return this.ERR_MAX_FEE_EXCEEDED;
    }

    this.paymentFee = newFee;
    return { ok: newFee };
  }

  toggleContractPause() {
    if (this.txSender !== this.contractOwner) {
      return this.ERR_OWNER_ONLY;
    }

    this.contractPaused = !this.contractPaused;
    return { ok: this.contractPaused };
  }

  // Read-only Functions
  getBalance(user) {
    return this.userBalances.get(user) || 0;
  }

  getUserProfile(user) {
    return this.userProfiles.get(user) || null;
  }

  getPayment(paymentId) {
    return this.payments.get(paymentId) || null;
  }

  getPaymentRequest(requestId) {
    return this.paymentRequests.get(requestId) || null;
  }

  getPaymentFee() {
    return this.paymentFee;
  }

  getContractStatus() {
    return {
      paused: this.contractPaused,
      nextPaymentId: this.nextPaymentId,
      paymentFee: this.paymentFee
    };
  }

  isUserVerified(user) {
    const profile = this.userProfiles.get(user);
    return profile ? profile.verified : false;
  }
}

describe('Mobile Payment Smart Contract', () => {
  let contract;
  const owner = 'SP3FBR2AGK5H9QBDH3EEN6DF8EK8JY7RX8QJ5SVTE';
  const user1 = 'SP2J6ZY48GV1EZ5V2V5RB9MP66SW86PYKKNRV9EJ7';
  const user2 = 'SP3K8BC0PPEVCV7NZ6QSRWPQ2JE9E5B6N3PA0KBR9';

  beforeEach(() => {
    contract = new MockPaymentContract();
  });

  describe('User Registration', () => {
    it('should register a new user successfully', () => {
      contract.setTxSender(user1);
      const result = contract.registerUser('+1234567890', 'user1@example.com');
      
      expect(result).toEqual({ ok: true });
      
      const profile = contract.getUserProfile(user1);
      expect(profile).toEqual({
        mobileNumber: '+1234567890',
        email: 'user1@example.com',
        verified: false,
        createdAt: 1
      });
      
      expect(contract.getBalance(user1)).toBe(0);
    });

    it('should prevent duplicate user registration', () => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
      
      const result = contract.registerUser('+0987654321', 'user1new@example.com');
      expect(result).toEqual(contract.ERR_USER_ALREADY_EXISTS);
    });
  });

  describe('User Verification', () => {
    beforeEach(() => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
    });

    it('should allow owner to verify a user', () => {
      contract.setTxSender(owner);
      const result = contract.verifyUser(user1);
      
      expect(result).toEqual({ ok: true });
      expect(contract.isUserVerified(user1)).toBe(true);
    });

    it('should prevent non-owner from verifying users', () => {
      contract.setTxSender(user2);
      const result = contract.verifyUser(user1);
      
      expect(result).toEqual(contract.ERR_OWNER_ONLY);
      expect(contract.isUserVerified(user1)).toBe(false);
    });

    it('should return error for non-existent user', () => {
      contract.setTxSender(owner);
      const result = contract.verifyUser(user2);
      
      expect(result).toEqual(contract.ERR_USER_NOT_FOUND);
    });
  });

  describe('Balance Management', () => {
    beforeEach(() => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
    });

    describe('Add Funds', () => {
      it('should add funds to user balance', () => {
        const result = contract.addFunds(1000);
        
        expect(result).toEqual({ ok: 1000 });
        expect(contract.getBalance(user1)).toBe(1000);
      });

      it('should reject invalid amount (zero)', () => {
        const result = contract.addFunds(0);
        expect(result).toEqual(contract.ERR_INVALID_AMOUNT);
      });

      it('should reject adding funds when contract is paused', () => {
        contract.setTxSender(owner);
        contract.toggleContractPause();
        
        contract.setTxSender(user1);
        const result = contract.addFunds(1000);
        
        expect(result).toEqual(contract.ERR_CONTRACT_PAUSED);
      });
    });

    describe('Withdraw Funds', () => {
      beforeEach(() => {
        contract.addFunds(2000);
      });

      it('should withdraw funds from user balance', () => {
        const result = contract.withdrawFunds(500);
        
        expect(result).toEqual({ ok: 500 });
        expect(contract.getBalance(user1)).toBe(1500);
      });

      it('should reject withdrawal with insufficient balance', () => {
        const result = contract.withdrawFunds(3000);
        expect(result).toEqual(contract.ERR_INSUFFICIENT_BALANCE);
      });

      it('should reject invalid amount (zero)', () => {
        const result = contract.withdrawFunds(0);
        expect(result).toEqual(contract.ERR_INVALID_AMOUNT);
      });
    });
  });

  describe('Payment Functions', () => {
    beforeEach(() => {
      // Register and fund users
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
      contract.addFunds(10000);
      
      contract.setTxSender(user2);
      contract.registerUser('+0987654321', 'user2@example.com');
    });

    describe('Send Payment', () => {
      it('should send payment successfully', () => {
        contract.setTxSender(user1);
        const result = contract.sendPayment(user2, 1000, 'Test payment');
        
        expect(result).toEqual({ ok: 1 });
        
        const fee = contract.calculateFee(1000);
        expect(contract.getBalance(user1)).toBe(10000 - 1000 - fee);
        expect(contract.getBalance(user2)).toBe(1000);
        
        const payment = contract.getPayment(1);
        expect(payment).toMatchObject({
          sender: user1,
          recipient: user2,
          amount: 1000,
          fee,
          status: 'completed',
          paymentType: 'transfer',
          description: 'Test payment'
        });
      });

      it('should reject payment to self', () => {
        contract.setTxSender(user1);
        const result = contract.sendPayment(user1, 1000, 'Self payment');
        
        expect(result).toEqual(contract.ERR_INVALID_RECIPIENT);
      });

      it('should reject payment with insufficient balance', () => {
        contract.setTxSender(user1);
        const result = contract.sendPayment(user2, 20000, 'Large payment');
        
        expect(result).toEqual(contract.ERR_INSUFFICIENT_BALANCE);
      });

      it('should reject payment to non-existent user', () => {
        const nonExistentUser = 'SP1HTBVD3S94Q5QZ34DVXZZ4ET1KDX48QSTWN2FLQ';
        contract.setTxSender(user1);
        const result = contract.sendPayment(nonExistentUser, 1000, 'Payment to nobody');
        
        expect(result).toEqual(contract.ERR_USER_NOT_FOUND);
      });

      it('should reject invalid amount', () => {
        contract.setTxSender(user1);
        const result = contract.sendPayment(user2, 0, 'Zero payment');
        
        expect(result).toEqual(contract.ERR_INVALID_AMOUNT);
      });
    });

    describe('Payment Requests', () => {
      it('should create payment request successfully', () => {
        contract.setTxSender(user2);
        const result = contract.requestPayment(user1, 500, 'Request for services', 100);
        
        expect(result).toEqual({ ok: 1 });
        
        const request = contract.getPaymentRequest(1);
        expect(request).toMatchObject({
          requester: user2,
          payer: user1,
          amount: 500,
          description: 'Request for services',
          status: 'pending'
        });
      });

      it('should pay request successfully', () => {
        // Create request
        contract.setTxSender(user2);
        contract.requestPayment(user1, 500, 'Service payment', 100);
        
        // Pay request
        contract.setTxSender(user1);
        const result = contract.payRequest(1);
        
        expect(result).toEqual({ ok: 2 });
        
        const fee = contract.calculateFee(500);
        expect(contract.getBalance(user1)).toBe(10000 - 500 - fee);
        expect(contract.getBalance(user2)).toBe(500);
        
        const request = contract.getPaymentRequest(1);
        expect(request.status).toBe('completed');
      });

      it('should reject payment by wrong user', () => {
        contract.setTxSender(user2);
        contract.requestPayment(user1, 500, 'Service payment', 100);
        
        // Try to pay with wrong user
        contract.setTxSender(user2);
        const result = contract.payRequest(1);
        
        expect(result).toEqual(contract.ERR_UNAUTHORIZED);
      });

      it('should reject payment of already processed request', () => {
        contract.setTxSender(user2);
        contract.requestPayment(user1, 500, 'Service payment', 100);
        
        contract.setTxSender(user1);
        contract.payRequest(1);
        
        // Try to pay again
        const result = contract.payRequest(1);
        expect(result).toEqual(contract.ERR_PAYMENT_ALREADY_PROCESSED);
      });

      it('should reject payment of expired request', () => {
        contract.setTxSender(user2);
        contract.requestPayment(user1, 500, 'Service payment', 5);
        
        // Simulate time passage by advancing timestamp beyond expiry
        for (let i = 0; i < 10; i++) {
          contract.getTimestamp();
        }
        
        contract.setTxSender(user1);
        const result = contract.payRequest(1);
        
        expect(result).toEqual(contract.ERR_REQUEST_EXPIRED);
      });
    });
  });

  describe('Admin Functions', () => {
    describe('Payment Fee Management', () => {
      it('should allow owner to set payment fee', () => {
        contract.setTxSender(owner);
        const result = contract.setPaymentFee(2000); // 0.2%
        
        expect(result).toEqual({ ok: 2000 });
        expect(contract.getPaymentFee()).toBe(2000);
      });

      it('should reject fee setting by non-owner', () => {
        contract.setTxSender(user1);
        const result = contract.setPaymentFee(2000);
        
        expect(result).toEqual(contract.ERR_OWNER_ONLY);
      });

      it('should reject fee above maximum', () => {
        contract.setTxSender(owner);
        const result = contract.setPaymentFee(15000); // 15% (above 10% max)
        
        expect(result).toEqual(contract.ERR_MAX_FEE_EXCEEDED);
      });
    });

    describe('Contract Pause', () => {
      it('should allow owner to pause contract', () => {
        contract.setTxSender(owner);
        const result = contract.toggleContractPause();
        
        expect(result).toEqual({ ok: true });
        expect(contract.getContractStatus().paused).toBe(true);
      });

      it('should allow owner to unpause contract', () => {
        contract.setTxSender(owner);
        contract.toggleContractPause(); // Pause
        const result = contract.toggleContractPause(); // Unpause
        
        expect(result).toEqual({ ok: false });
        expect(contract.getContractStatus().paused).toBe(false);
      });

      it('should reject pause toggle by non-owner', () => {
        contract.setTxSender(user1);
        const result = contract.toggleContractPause();
        
        expect(result).toEqual(contract.ERR_OWNER_ONLY);
      });
    });
  });

  describe('Read-only Functions', () => {
    beforeEach(() => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
      contract.addFunds(5000);
    });

    it('should return correct user balance', () => {
      expect(contract.getBalance(user1)).toBe(5000);
      expect(contract.getBalance(user2)).toBe(0);
    });

    it('should return user profile', () => {
      const profile = contract.getUserProfile(user1);
      expect(profile).toMatchObject({
        mobileNumber: '+1234567890',
        email: 'user1@example.com',
        verified: false
      });
    });

    it('should return contract status', () => {
      const status = contract.getContractStatus();
      expect(status).toMatchObject({
        paused: false,
        nextPaymentId: 1,
        paymentFee: 1000
      });
    });

    it('should return user verification status', () => {
      expect(contract.isUserVerified(user1)).toBe(false);
      
      contract.setTxSender(owner);
      contract.verifyUser(user1);
      
      expect(contract.isUserVerified(user1)).toBe(true);
    });
  });

  describe('Fee Calculation', () => {
    it('should calculate fees correctly', () => {
      expect(contract.calculateFee(10000)).toBe(1); // 0.1% of 10000
      expect(contract.calculateFee(100000)).toBe(10); // 0.1% of 100000
      expect(contract.calculateFee(1000)).toBe(0); // 0.1% of 1000 (rounded down)
    });

    it('should calculate fees with different fee rates', () => {
      contract.setTxSender(owner);
      contract.setPaymentFee(5000); // 0.5%
      
      expect(contract.calculateFee(10000)).toBe(5); // 0.5% of 10000
      expect(contract.calculateFee(100000)).toBe(50); // 0.5% of 100000
    });
  });

  describe('Edge Cases and Error Handling', () => {
    it('should handle multiple rapid transactions', () => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
      contract.addFunds(10000);
      
      contract.setTxSender(user2);
      contract.registerUser('+0987654321', 'user2@example.com');
      
      // Rapid payments
      contract.setTxSender(user1);
      const result1 = contract.sendPayment(user2, 100, 'Payment 1');
      const result2 = contract.sendPayment(user2, 200, 'Payment 2');
      const result3 = contract.sendPayment(user2, 300, 'Payment 3');
      
      expect(result1).toEqual({ ok: 1 });
      expect(result2).toEqual({ ok: 2 });
      expect(result3).toEqual({ ok: 3 });
      
      expect(contract.getBalance(user2)).toBe(600);
    });

    it('should handle zero balance operations', () => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
      
      const withdrawResult = contract.withdrawFunds(100);
      expect(withdrawResult).toEqual(contract.ERR_INSUFFICIENT_BALANCE);
      
      contract.setTxSender(user2);
      contract.registerUser('+0987654321', 'user2@example.com');
      
      contract.setTxSender(user1);
      const paymentResult = contract.sendPayment(user2, 100, 'Payment');
      expect(paymentResult).toEqual(contract.ERR_INSUFFICIENT_BALANCE);
    });

    it('should maintain transaction history', () => {
      contract.setTxSender(user1);
      contract.registerUser('+1234567890', 'user1@example.com');
      contract.addFunds(5000);
      
      contract.setTxSender(user2);
      contract.registerUser('+0987654321', 'user2@example.com');
      
      contract.setTxSender(user1);
      contract.sendPayment(user2, 1000, 'First payment');
      
      const payment = contract.getPayment(1);
      expect(payment).toBeDefined();
      expect(payment.sender).toBe(user1);
      expect(payment.recipient).toBe(user2);
      expect(payment.amount).toBe(1000);
      expect(payment.status).toBe('completed');
    });
  });
});