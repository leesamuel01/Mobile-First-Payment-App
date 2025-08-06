;; Mobile-First Payment App Smart Contract
;; A comprehensive payment system built for mobile applications

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-insufficient-balance (err u101))
(define-constant err-invalid-amount (err u102))
(define-constant err-user-not-found (err u103))
(define-constant err-payment-not-found (err u104))
(define-constant err-payment-already-processed (err u105))
(define-constant err-invalid-recipient (err u106))

;; Data Variables
(define-data-var payment-fee uint u1000) ;; 0.1% fee (1000 basis points = 1%)
(define-data-var next-payment-id uint u1)
(define-data-var contract-paused bool false)
(define-data-var current-timestamp uint u0)

;; Data Maps
(define-map user-balances principal uint)
(define-map user-profiles 
  principal 
  {
    mobile-number: (string-ascii 15),
    email: (string-ascii 50),
    verified: bool,
    created-at: uint
  }
)

(define-map payments
  uint
  {
    sender: principal,
    recipient: principal,
    amount: uint,
    fee: uint,
    status: (string-ascii 20),
    payment-type: (string-ascii 20),
    description: (string-ascii 100),
    created-at: uint,
    processed-at: (optional uint)
  }
)

(define-map payment-requests
  uint
  {
    requester: principal,
    payer: principal,
    amount: uint,
    description: (string-ascii 100),
    status: (string-ascii 20),
    created-at: uint,
    expires-at: uint
  }
)

;; User Management Functions

;; Register a new user profile
(define-public (register-user (mobile-number (string-ascii 15)) (email (string-ascii 50)))
  (begin
    (asserts! (is-none (map-get? user-profiles tx-sender)) (err u107))
    (map-set user-profiles 
      tx-sender
      {
        mobile-number: mobile-number,
        email: email,
        verified: false,
        created-at: (get-timestamp)
      }
    )
    (map-set user-balances tx-sender u0)
    (ok true)
  )
)

;; Verify user (admin only)
(define-public (verify-user (user principal))
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (match (map-get? user-profiles user)
      profile (begin
        (map-set user-profiles user (merge profile { verified: true }))
        (ok true)
      )
      err-user-not-found
    )
  )
)

;; Balance Management Functions

;; Add funds to user balance (simulating deposit)
(define-public (add-funds (amount uint))
  (begin
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (not (var-get contract-paused)) (err u108))
    (let ((current-balance (default-to u0 (map-get? user-balances tx-sender))))
      (map-set user-balances tx-sender (+ current-balance amount))
      (ok amount)
    )
  )
)

;; Withdraw funds from user balance
(define-public (withdraw-funds (amount uint))
  (begin
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (not (var-get contract-paused)) (err u108))
    (let ((current-balance (default-to u0 (map-get? user-balances tx-sender))))
      (asserts! (>= current-balance amount) err-insufficient-balance)
      (map-set user-balances tx-sender (- current-balance amount))
      (ok amount)
    )
  )
)

;; Payment Functions

;; Send payment to another user
(define-public (send-payment (recipient principal) (amount uint) (description (string-ascii 100)))
  (begin
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (not (is-eq tx-sender recipient)) err-invalid-recipient)
    (asserts! (not (var-get contract-paused)) (err u108))
    (asserts! (is-some (map-get? user-profiles recipient)) err-user-not-found)
    
    (let (
      (fee (calculate-fee amount))
      (total-deduction (+ amount fee))
      (sender-balance (default-to u0 (map-get? user-balances tx-sender)))
      (recipient-balance (default-to u0 (map-get? user-balances recipient)))
      (payment-id (var-get next-payment-id))
    )
      (asserts! (>= sender-balance total-deduction) err-insufficient-balance)
      
      ;; Update balances
      (map-set user-balances tx-sender (- sender-balance total-deduction))
      (map-set user-balances recipient (+ recipient-balance amount))
      
      ;; Record payment
      (map-set payments payment-id
        {
          sender: tx-sender,
          recipient: recipient,
          amount: amount,
          fee: fee,
          status: "completed",
          payment-type: "transfer",
          description: description,
          created-at: (get-timestamp),
          processed-at: (some (get-timestamp))
        }
      )
      
      ;; Increment payment ID
      (var-set next-payment-id (+ payment-id u1))
      (ok payment-id)
    )
  )
)

;; Request payment from another user
(define-public (request-payment (payer principal) (amount uint) (description (string-ascii 100)) (expires-in-blocks uint))
  (begin
    (asserts! (> amount u0) err-invalid-amount)
    (asserts! (not (is-eq tx-sender payer)) err-invalid-recipient)
    (asserts! (is-some (map-get? user-profiles payer)) err-user-not-found)
    (asserts! (not (var-get contract-paused)) (err u108))
    
    (let ((request-id (var-get next-payment-id)))
      (map-set payment-requests request-id
        {
          requester: tx-sender,
          payer: payer,
          amount: amount,
          description: description,
          status: "pending",
          created-at: (get-timestamp),
          expires-at: (+ (get-timestamp) expires-in-blocks)
        }
      )
      
      (var-set next-payment-id (+ request-id u1))
      (ok request-id)
    )
  )
)

;; Pay a payment request
(define-public (pay-request (request-id uint))
  (begin
    (asserts! (not (var-get contract-paused)) (err u108))
    (match (map-get? payment-requests request-id)
      request (begin
        (asserts! (is-eq tx-sender (get payer request)) (err u109))
        (asserts! (is-eq (get status request) "pending") err-payment-already-processed)
        (asserts! (< (var-get current-timestamp) (get expires-at request)) (err u110))
        
        (let (
          (amount (get amount request))
          (fee (calculate-fee amount))
          (total-deduction (+ amount fee))
          (payer-balance (default-to u0 (map-get? user-balances tx-sender)))
          (requester-balance (default-to u0 (map-get? user-balances (get requester request))))
          (payment-id (var-get next-payment-id))
        )
          (asserts! (>= payer-balance total-deduction) err-insufficient-balance)
          
          ;; Update balances
          (map-set user-balances tx-sender (- payer-balance total-deduction))
          (map-set user-balances (get requester request) (+ requester-balance amount))
          
          ;; Update request status
          (map-set payment-requests request-id (merge request { status: "completed" }))
          
          ;; Record payment
          (map-set payments payment-id
            {
              sender: tx-sender,
              recipient: (get requester request),
              amount: amount,
              fee: fee,
              status: "completed",
              payment-type: "request",
              description: (get description request),
              created-at: (get-timestamp),
              processed-at: (some (get-timestamp))
            }
          )
          
          (var-set next-payment-id (+ payment-id u1))
          (ok payment-id)
        )
      )
      err-payment-not-found
    )
  )
)

;; Utility Functions

;; Get current timestamp (incremental counter-based approach)
(define-private (get-timestamp)
  (let ((current-time (var-get current-timestamp)))
    (var-set current-timestamp (+ current-time u1))
    (+ current-time u1)
  )
)

;; Calculate payment fee
(define-private (calculate-fee (amount uint))
  (/ (* amount (var-get payment-fee)) u100000) ;; Fee in basis points
)

;; Admin Functions

;; Set payment fee (owner only)
(define-public (set-payment-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (asserts! (<= new-fee u10000) (err u111)) ;; Max 10% fee
    (var-set payment-fee new-fee)
    (ok new-fee)
  )
)

;; Pause/unpause contract (owner only)
(define-public (toggle-contract-pause)
  (begin
    (asserts! (is-eq tx-sender contract-owner) err-owner-only)
    (var-set contract-paused (not (var-get contract-paused)))
    (ok (var-get contract-paused))
  )
)

;; Read-only Functions

;; Get user balance
(define-read-only (get-balance (user principal))
  (default-to u0 (map-get? user-balances user))
)

;; Get user profile
(define-read-only (get-user-profile (user principal))
  (map-get? user-profiles user)
)

;; Get payment details
(define-read-only (get-payment (payment-id uint))
  (map-get? payments payment-id)
)

;; Get payment request details
(define-read-only (get-payment-request (request-id uint))
  (map-get? payment-requests request-id)
)

;; Get current payment fee
(define-read-only (get-payment-fee)
  (var-get payment-fee)
)

;; Get contract status
(define-read-only (get-contract-status)
  {
    paused: (var-get contract-paused),
    next-payment-id: (var-get next-payment-id),
    payment-fee: (var-get payment-fee)
  }
)

;; Check if user is verified
(define-read-only (is-user-verified (user principal))
  (match (map-get? user-profiles user)
    profile (get verified profile)
    false
  )
)