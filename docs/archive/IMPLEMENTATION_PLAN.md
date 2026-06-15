# Implementation Plan: Gunnars Notebook Optimization Fixes

**Timeline**: 2-3 weeks (Aggressive)  
**Scope**: Full Scope (P1 + P2 + P3)  
**Testing**: Extensive

---

## Phase 1: Security & Critical Fixes (Days 1-5)

### Goal: Address all P1 items - security vulnerabilities and critical performance issues

### Week 1 Schedule

#### Day 1-2: API Key Encryption (P1-Critical)

**Task 1.1: Implement AES-256-GCM encryption for API keys**

```
File: src-tauri/src/encryption.rs (NEW)
- Add encryption module with machine-derived key
- Implement encrypt/decrypt functions
- Add key derivation from machine ID
```

```
File: src-tauri/src/commands.rs
- Update settings_get to decrypt before returning
- Update settings_update to encrypt before storing
```

**Dependencies**: None  
**Validation**:

- Unit test: encrypt/decrypt roundtrip
- Integration: verify settings UI shows decrypted values  
  **Testing**: Verify API keys not readable in plaintext in DB

**Task 1.2: Migrate existing API keys to encrypted format**

```
Script: migration_encrypt_keys.rs
- Read existing plaintext keys
- Encrypt and update in place
- Log migration status
```

**Dependencies**: 1.1  
**Validation**: All stored keys are now encrypted  
**Testing**: Verify app starts and settings load correctly

#### Day 3: API Server Authentication (P1-Critical)

**Task 1.3: Add API key middleware to API server**

```
File: src-tauri/src/api_server.rs
- Add Authorization header validation
- Implement optional API key check
- Add /v1/auth/validate endpoint
```

**Dependencies**: 1.1  
**Validation**: Requests without valid key return 401  
**Testing**:

- curl without key → 401
- curl with key → 200

**Task 1.4: Add ZeroClaw config documentation**

```
File: docs/ZEROCLAW_CONFIG.md
- Document API key requirement
- Show config format
```

**Dependencies**: 1.3  
**Validation**: ZeroClaw can connect with key  
**Testing**: Test ZeroClaw connection with authenticated requests

#### Day 4: Telegram Model Warmup Fix (P1-Critical)

**Task 1.5: Move model warmup to main.rs startup**

```
File: src-tauri/src/main.rs
- Ensure model warmup completes before Telegram bot starts
- Add proper async coordination
```

```
File: src-tauri/src/telegram_bot.rs
- Remove per-message warmup call
- Add startup wait for model readiness
```

**Dependencies**: None (existing code)  
**Validation**: First Telegram message response < 3s  
**Testing**:

- Cold start Ollama
- Send Telegram message
- Measure response time

#### Day 5: Security Audit & Testing (P1)

**Task 1.6: SQL injection audit**

```
Review: All database.rs and commands.rs queries
- Identify any format!() SQL patterns
- Convert to parameterized queries
```

**Dependencies**: All above  
**Validation**: No SQL injection vectors  
**Testing**: Fuzz test with malicious input

**Task 1.7: Phase 1 Integration Tests**

```
- Test full auth flow
- Test encrypted settings
- Test Telegram message latency
- Test ZeroClaw connection
```

**Dependencies**: All P1 tasks  
**Pass Criteria**: All security tests pass, latency < 3s

---

## Phase 2: Performance & Reliability (Days 6-12)

### Goal: Address P2 items - connection pooling, validation, retry logic

#### Day 6-7: Connection Pooling (P2-High)

**Task 2.1: Implement read-write connection separation**

```
File: src-tauri/src/database.rs
- Add multiple connection support (readers)
- Implement connection checkout/checkin
- Add health validation on checkout
```

**Dependencies**: None  
**Validation**: Concurrent reads don't block  
**Testing**:

- Load test with 10 concurrent queries
- Measure latency reduction

**Task 2.2: Add query result caching**

```
File: src-tauri/src/cache.rs (NEW)
- Implement in-memory cache with TTL
- Cache: settings, project list, model list
```

**Dependencies**: 2.1  
**Validation**: Cache hits reduce DB load  
**Testing**: Verify cache invalidation works

#### Day 8-9: Action Block Improvements (P2-High)

**Task 2.3: Add JSON Schema validation for action blocks**

```
File: src-tauri/src/commands.rs
- Add validate_action_block() function
- Define allowed tools list
- Implement schema checking
```

**Dependencies**: None  
**Validation**: Invalid blocks rejected with clear error  
**Testing**:

- Valid block → passes
- Invalid tool → rejected
- Missing args → rejected

**Task 2.4: Implement retry logic for CRUD actions**

```
File: src-tauri/src/commands.rs
- Add execute_crud_action_with_retry()
- Implement exponential backoff
- Add transient error detection
```

**Dependencies**: 2.3  
**Validation**: Transient failures retry 3x  
**Testing**: Simulate DB transient failures

#### Day 10-11: Model Availability & Rate Limiting (P2-High)

**Task 2.5: Implement model availability health checker**

```
File: src-tauri/src/health_monitor.rs (NEW)
- Periodic health checks (every 5 min)
- Update health cache table
- Emit events on state changes
```

**Dependencies**: None  
**Validation**: Health status accurate within 5 min  
**Testing**:

- Stop Ollama → health shows unhealthy
- Start Ollama → health shows healthy

**Task 2.6: Add per-client rate limiting**

```
File: src-tauri/src/api_server.rs
- Add rate limit middleware
- Track requests per IP
- Implement 429 responses
```

**Dependencies**: 2.5  
**Validation**: > 100 req/min → 429  
**Testing**:

- 101 rapid requests → 429 returned
- After 1 min → limit resets

#### Day 12: Phase 2 Integration Tests

**Task 2.7: Performance benchmarking**

```
- Concurrent query performance
- Cache hit rate measurement
- Rate limiting verification
```

**Dependencies**: All P2 tasks  
**Pass Criteria**: 50% latency improvement on queries

---

## Phase 3: UX & Polish (Days 13-21)

### Goal: Address P3 items - streaming, health endpoints, Telegram improvements

#### Day 13-14: Response Streaming (P3-Medium)

**Task 3.1: Implement SSE streaming for notebook endpoint**

```
File: src-tauri/src/api_server.rs
- Add streaming variant of chat endpoint
- Use axum_sse for token streaming
- Update Telegram to handle stream
```

**Dependencies**: None  
**Validation**: Tokens arrive incrementally  
**Testing**:

- Verify streaming works
- Measure time-to-first-token

#### Day 15-16: Health & Observability (P3-Medium)

**Task 3.2: Enhance health endpoint**

```
File: src-tauri/src/api_server.rs
- Add Ollama status
- Add DB status
- Add model list
- Add uptime counter
```

**Dependencies**: 2.5  
**Validation**: Health shows all subsystem status  
**Testing**: /health returns full status

**Task 3.3: Add structured logging**

```
File: src-tauri/src/main.rs
- Add request IDs for tracing
- Log levels: error, warn, info, debug
- Add log aggregation
```

**Dependencies**: None  
**Validation**: All requests traceable  
**Testing**: Verify logs contain request IDs

#### Day 17-18: Telegram Improvements (P3-Medium)

**Task 3.4: Externalize model configuration**

```
File: src-tauri/src/telegram_bot.rs
- Read model from settings/cache
- Remove hardcoded model names
```

**Dependencies**: 2.2  
**Validation**: Model configurable via settings  
**Testing**: Change model in settings → bot uses it

**Task 3.5: Add message queue for concurrency**

```
File: src-tauri/src/telegram_bot.rs
- Add worker pool (4 workers)
- Channel-based message distribution
- Handle concurrent messages
```

**Dependencies**: 3.4  
**Validation**: 10 simultaneous messages handled  
**Testing**: Send 10 messages, verify all processed

#### Day 19-20: Feature Parity (P3-Low)

**Task 3.6: Implement feature capability validation**

```
File: src-tauri/src/commands.rs
- Check provider capabilities
- Validate task + provider compatibility
- Return clear error messages
```

**Dependencies**: 2.5  
**Validation**: Vision request to cloud → error with suggestion  
**Testing**: Request vision with cloud-only → helpful error

**Task 3.7: Add offline mode indicator**

```
Frontend: src/renderer/components/Header.tsx
- Show cloud status in header
- Indicate when features unavailable
```

**Dependencies**: 3.6  
**Validation**: UI shows offline when appropriate  
**Testing**: Disable cloud → indicator shows

#### Day 21: Final Integration & Release

**Task 3.8: Comprehensive integration tests**

```
- Full workflow: Telegram → AI → DB → UI
- ZeroClaw → API → Ollama → response
- Security: auth, encryption, rate limiting
- Performance: latency, throughput, caching
```

**Dependencies**: All tasks  
**Pass Criteria**: All tests pass

**Task 3.9: Documentation update**

```
- Update AGENTS.md with new features
- Update USER_GUIDE.md with config changes
- Add migration guide for encryption
```

**Dependencies**: All tasks  
**Validation**: Documentation accurate  
**Testing**: Peer review of docs

---

## Summary: Daily Execution Grid

| Day | Phase | Tasks    | Focus                   |
| --- | ----- | -------- | ----------------------- |
| 1   | P1    | 1.1      | Encryption module       |
| 2   | P1    | 1.1, 1.2 | Encryption + migration  |
| 3   | P1    | 1.3      | API auth middleware     |
| 4   | P1    | 1.4, 1.5 | Telegram warmup         |
| 5   | P1    | 1.6, 1.7 | Security audit + tests  |
| 6   | P2    | 2.1      | Connection pooling      |
| 7   | P2    | 2.1, 2.2 | Pool + caching          |
| 8   | P2    | 2.3      | Action block validation |
| 9   | P2    | 2.4      | Retry logic             |
| 10  | P2    | 2.5      | Health monitoring       |
| 11  | P2    | 2.6      | Rate limiting           |
| 12  | P2    | 2.7      | Phase 2 tests           |
| 13  | P3    | 3.1      | SSE streaming           |
| 14  | P3    | 3.1, 3.2 | Streaming + health      |
| 15  | P3    | 3.2, 3.3 | Health + logging        |
| 16  | P3    | 3.3      | Observability           |
| 17  | P3    | 3.4      | Telegram config         |
| 18  | P3    | 3.5      | Message queue           |
| 19  | P3    | 3.6      | Feature parity          |
| 20  | P3    | 3.7      | Offline indicator       |
| 21  | P3    | 3.8, 3.9 | Final tests + docs      |

---

## Dependencies Map

```
P1 (Days 1-5)
├── 1.1 Encryption module ← None
├── 1.2 Key migration ← 1.1
├── 1.3 API auth ← 1.1
├── 1.4 ZeroClaw docs ← 1.3
├── 1.5 Telegram warmup ← None
├── 1.6 SQL audit ← All P1
└── 1.7 P1 tests ← All P1

P2 (Days 6-12)
├── 2.1 Connection pool ← None
├── 2.2 Caching ← 2.1
├── 2.3 Action validation ← None
├── 2.4 Retry logic ← 2.3
├── 2.5 Health monitor ← None
├── 2.6 Rate limiting ← 2.5
└── 2.7 P2 tests ← All P2

P3 (Days 13-21)
├── 3.1 Streaming ← None
├── 3.2 Health enhanced ← 2.5
├── 3.3 Logging ← None
├── 3.4 Telegram config ← 2.2
├── 3.5 Message queue ← 3.4
├── 3.6 Feature parity ← 2.5
├── 3.7 Offline UI ← 3.6
└── 3.8, 3.9 Final ← All
```

---

## Risk Assessment

| Risk                             | Impact   | Mitigation                                             |
| -------------------------------- | -------- | ------------------------------------------------------ |
| Encryption key loss              | Critical | Backup mechanism, key derivation from multiple sources |
| API auth breaks ZeroClaw         | High     | Graceful degradation, backward compatibility           |
| Connection pool deadlock         | High     | Thorough load testing before release                   |
| Streaming breaks response format | Medium   | Version API endpoint (/v2/)                            |
| Telegram queue memory            | Medium   | Implement message TTL, max queue size                  |

---

## Success Criteria

- [ ] All P1 security fixes implemented and tested
- [ ] Database query latency reduced by 50%
- [ ] Telegram first-message latency < 3 seconds
- [ ] Rate limiting prevents abuse
- [ ] Health endpoint provides full system visibility
- [ ] Documentation updated
- [ ] No regression in existing functionality
