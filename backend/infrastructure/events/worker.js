const { claimNext, markDelivered, markFailed } = require('./outbox');

class EventWorker {
  constructor({ handlers, pollMs = 1000, leaseMs = 30000, logger = console }) {
    this.handlers = handlers;
    this.pollMs = pollMs;
    this.leaseMs = leaseMs;
    this.logger = logger;
    this.timer = null;
    this.running = false;
    this.inFlight = null;
  }

  async processNext() {
    const event = await claimNext({ leaseMs: this.leaseMs });
    if (!event) return false;
    try {
      const handler = this.handlers[event.type];
      if (!handler) throw new Error(`No handler registered for event type ${event.type}`);
      await handler(event.payload, event);
      const delivery = await markDelivered(event);
      if (delivery.modifiedCount !== 1) {
        this.logger.warn('Outbox lease lost before delivery acknowledgement:', event.eventId);
      }
    } catch (error) {
      await markFailed(event, error);
      this.logger.error('Outbox event delivery failed:', event.type, error.message);
    }
    return true;
  }

  async tick() {
    if (!this.running) return;
    try {
      while (this.running && await this.processNext()) { /* drain available work */ }
    } catch (error) {
      this.logger.error('Outbox worker tick failed:', error.message);
    } finally {
      if (this.running) this.timer = setTimeout(() => { this.inFlight = this.tick(); }, this.pollMs);
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.inFlight = this.tick();
  }

  async stop() {
    this.running = false;
    clearTimeout(this.timer);
    await this.inFlight;
  }
}

module.exports = { EventWorker };
