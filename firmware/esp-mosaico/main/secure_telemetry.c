#include "secure_telemetry.h"
#include "pairing_crypto.h"
#include "esp_random.h"
#include "psa/crypto.h"
#include <string.h>

static psa_key_id_t key_id;
static uint8_t identity[7];
static uint8_t challenge[SECURE_CHALLENGE];
static uint64_t counter;

bool secure_telemetry_init(const uint8_t key[32], const uint8_t mac[6], uint8_t sensor)
{
    if (psa_crypto_init() != PSA_SUCCESS) return false;
    psa_key_attributes_t attrs = PSA_KEY_ATTRIBUTES_INIT;
    psa_set_key_type(&attrs, PSA_KEY_TYPE_AES);
    psa_set_key_bits(&attrs, 256);
    psa_set_key_algorithm(&attrs, PSA_ALG_GCM);
    psa_set_key_usage_flags(&attrs, PSA_KEY_USAGE_ENCRYPT | PSA_KEY_USAGE_DECRYPT);
    const psa_status_t status = psa_import_key(&attrs, key, 32, &key_id);
    psa_reset_key_attributes(&attrs);
    if (status != PSA_SUCCESS) return false;
    memcpy(identity, mac, 6);
    identity[6] = sensor;
    return true;
}

bool secure_telemetry_accept_challenge(const uint8_t *packet, size_t size)
{
    if (size != SECURE_CHALLENGE_PACKET || memcmp(packet, "BCH1", 4) ||
        memcmp(packet + 4, identity, sizeof(identity))) return false;
    uint8_t next[SECURE_CHALLENGE];
    size_t written = 0;
    const psa_status_t status = psa_aead_decrypt(key_id, PSA_ALG_GCM, packet + SECURE_HEADER, SECURE_NONCE,
        packet, SECURE_HEADER, packet + SECURE_HEADER + SECURE_NONCE, SECURE_CHALLENGE + SECURE_TAG,
        next, sizeof(next), &written);
    if (status != PSA_SUCCESS || written != sizeof(next)) {
        pairing_wipe(next, sizeof(next));
        return false;
    }
    if (memcmp(next, challenge, sizeof(next))) {
        memcpy(challenge, next, sizeof(next));
        // Keep counter monotonic over challenge changes within this boot.
    }
    pairing_wipe(next, sizeof(next));
    return true;
}

bool secure_telemetry_encode(const uint8_t *payload, size_t size, uint8_t *out, size_t *written)
{
    if (size > SECURE_MAX_PAYLOAD || counter >= INT64_MAX) return false;
    uint8_t plain[SECURE_CHALLENGE + SECURE_COUNTER + SECURE_MAX_PAYLOAD];
    memcpy(plain, challenge, SECURE_CHALLENGE);
    const uint64_t seq = ++counter;
    for (size_t i = 0; i < SECURE_COUNTER; ++i) plain[SECURE_CHALLENGE + i] = (uint8_t)(seq >> (8*i));
    memcpy(plain + SECURE_CHALLENGE + SECURE_COUNTER, payload, size);
    memcpy(out, "BSE1", 4);
    memcpy(out + 4, identity, sizeof(identity));
    esp_fill_random(out + SECURE_HEADER, SECURE_NONCE);
    size_t encoded = 0;
    const psa_status_t status = psa_aead_encrypt(key_id, PSA_ALG_GCM, out + SECURE_HEADER, SECURE_NONCE,
        out, SECURE_HEADER, plain, SECURE_CHALLENGE + SECURE_COUNTER + size,
        out + SECURE_HEADER + SECURE_NONCE, SECURE_MAX_PACKET - SECURE_HEADER - SECURE_NONCE, &encoded);
    pairing_wipe(plain, sizeof(plain));
    if (status != PSA_SUCCESS) return false;
    *written = SECURE_HEADER + SECURE_NONCE + encoded;
    return true;
}
