#pragma once
#include <string>
#include <cstdint>
#include <cstddef>

namespace sms {
constexpr size_t MAX_SMS_CHARACTERS = 400;
constexpr size_t MAX_SMS_SEGMENTS = 6;
inline void hexByte(std::string &out, uint8_t value) {
    const char *digits = "0123456789ABCDEF";
    out += digits[value >> 4]; out += digits[value & 15];
}
inline bool validPhone(const std::string &s) {
    if (s.size() < 3 || s.size() > 16 || s[0] != '+' || s[1] == '0') return false;
    for (size_t i = 1; i < s.size(); ++i) if (s[i] < '0' || s[i] > '9') return false;
    return true;
}
inline bool gsm7Encode(uint16_t cp, uint8_t &first, uint8_t &second, size_t &length) {
    length = 1;
    if (cp == '\f' || cp == 0x000C) { first = 0x1B; second = 0x0A; length = 2; return true; }
    switch (cp) {
        case '^': first = 0x1B; second = 0x14; length = 2; return true;
        case '{': first = 0x1B; second = 0x28; length = 2; return true;
        case '}': first = 0x1B; second = 0x29; length = 2; return true;
        case '\\': first = 0x1B; second = 0x2F; length = 2; return true;
        case '[': first = 0x1B; second = 0x3C; length = 2; return true;
        case '~': first = 0x1B; second = 0x3D; length = 2; return true;
        case ']': first = 0x1B; second = 0x3E; length = 2; return true;
        case '|': first = 0x1B; second = 0x40; length = 2; return true;
        case 0x20AC: first = 0x1B; second = 0x65; length = 2; return true;
    }
    if (cp >= 0x20 && cp <= 0x3F) {
        if (cp == '$') first = 0x02;
        else first = static_cast<uint8_t>(cp);
        return true;
    }
    if (cp == '@') { first = 0x00; return true; }
    if ((cp >= 'A' && cp <= 'Z') || cp == '_') { first = static_cast<uint8_t>(cp); return true; }
    if (cp >= 'a' && cp <= 'z') { first = static_cast<uint8_t>(cp); return true; }
    switch (cp) {
        case 0x00A3: first=0x01; return true; case 0x00A5: first=0x03; return true;
        case 0x00E8: first=0x04; return true; case 0x00E9: first=0x05; return true;
        case 0x00F9: first=0x06; return true; case 0x00EC: first=0x07; return true;
        case 0x00F2: first=0x08; return true; case 0x00C7: first=0x09; return true;
        case 0x000A: first=0x0A; return true; case 0x00D8: first=0x0B; return true;
        case 0x00F8: first=0x0C; return true; case 0x000D: first=0x0D; return true;
        case 0x00C5: first=0x0E; return true; case 0x00E5: first=0x0F; return true;
        case 0x0394: first=0x10; return true; case 0x03A6: first=0x12; return true;
        case 0x0393: first=0x13; return true; case 0x039B: first=0x14; return true;
        case 0x03A9: first=0x15; return true; case 0x03A0: first=0x16; return true;
        case 0x03A8: first=0x17; return true; case 0x03A3: first=0x18; return true;
        case 0x0398: first=0x19; return true; case 0x039E: first=0x1A; return true;
        case 0x00C6: first=0x1C; return true; case 0x00E6: first=0x1D; return true;
        case 0x00DF: first=0x1E; return true; case 0x00C9: first=0x1F; return true;
        case 0x00A4: first=0x24; return true; case 0x00A1: first=0x40; return true;
        case 0x00C4: first=0x5B; return true; case 0x00D6: first=0x5C; return true;
        case 0x00D1: first=0x5D; return true; case 0x00DC: first=0x5E; return true;
        case 0x00A7: first=0x5F; return true; case 0x00BF: first=0x60; return true;
        case 0x00E4: first=0x7B; return true; case 0x00F6: first=0x7C; return true;
        case 0x00F1: first=0x7D; return true; case 0x00FC: first=0x7E; return true;
        case 0x00E0: first=0x7F; return true;
        default: return false;
    }
}
// Prefer GSM-7 whenever the whole message is representable. `parts` contains
// raw septet bytes for GSM-7, or hexadecimal UCS-2 data for the fallback.
inline bool encodeText(const std::string &text, std::string (&parts)[MAX_SMS_SEGMENTS], size_t &partCount,
                       bool &gsm7, std::string &error) {
    for (auto &part : parts) part.clear();
    partCount = 0; gsm7 = false; error.clear();
    uint16_t characters[MAX_SMS_CHARACTERS];
    size_t count = 0;
    bool allGsm7 = true;
    size_t septetCount = 0;
    for (size_t i = 0; i < text.size();) {
        uint8_t c = static_cast<uint8_t>(text[i++]);
        uint32_t cp = 0; unsigned extra = 0; uint32_t minimum = 0;
        if (c < 0x80) cp = c;
        else if (c >= 0xC2 && c <= 0xDF) { cp = c & 31; extra = 1; minimum = 0x80; }
        else if (c >= 0xE0 && c <= 0xEF) { cp = c & 15; extra = 2; minimum = 0x800; }
        else { error = "Use UTF-8 BMP text; emoji are not supported"; return false; }
        if (i + extra > text.size()) { error = "Invalid UTF-8"; return false; }
        while (extra--) {
            uint8_t next = static_cast<uint8_t>(text[i++]);
            if ((next & 0xC0) != 0x80) { error = "Invalid UTF-8"; return false; }
            cp = (cp << 6) | (next & 63);
        }
        if (cp < minimum || cp == 0 || (cp >= 0xD800 && cp <= 0xDFFF)) {
            error = "Invalid UCS-2 character"; return false;
        }
        if (++count > MAX_SMS_CHARACTERS) { error = "Message exceeds 400 characters"; return false; }
        characters[count - 1] = static_cast<uint16_t>(cp);
        uint8_t first = 0, second = 0; size_t encodedLength = 0;
        if (gsm7Encode(static_cast<uint16_t>(cp), first, second, encodedLength)) septetCount += encodedLength;
        else allGsm7 = false;
    }
    if (!count) { error = "Message must not be empty"; return false; }
    if (allGsm7) {
        if (septetCount > MAX_SMS_SEGMENTS * 153) { error = "Message exceeds six GSM-7 segments"; return false; }
        gsm7 = true;
        const size_t capacity = septetCount <= 160 ? 160 : 153;
        partCount = 1;
        for (size_t i = 0; i < count; ++i) {
            uint8_t first = 0, second = 0; size_t length = 0;
            gsm7Encode(characters[i], first, second, length);
            if (parts[partCount - 1].size() + length > capacity) {
                if (partCount == MAX_SMS_SEGMENTS) { error = "Message exceeds six GSM-7 segments"; return false; }
                ++partCount;
            }
            if (parts[partCount - 1].size() + length > capacity) {
                error = "Message exceeds six GSM-7 segments"; return false;
            }
            parts[partCount - 1] += static_cast<char>(first);
            if (length == 2) parts[partCount - 1] += static_cast<char>(second);
        }
        return true;
    }
    partCount = count <= 70 ? 1 : (count + 66) / 67;
    for (size_t i = 0; i < count; ++i) {
        std::string &part = parts[partCount == 1 ? 0 : i / 67];
        hexByte(part, characters[i] >> 8); hexByte(part, characters[i] & 255);
    }
    return true;
}
inline void appendPackedByte(std::string &out, uint8_t value) { hexByte(out, value); }
inline std::string makePdu(const std::string &phone, const std::string &body,
                           bool gsm7, bool concatenated = false,
                           uint8_t reference = 0, uint8_t sequence = 1,
                           uint8_t totalSegments = 2) {
    std::string pdu = concatenated ? "004100" : "000100";
    hexByte(pdu, phone.size() - 1); pdu += "91";
    for (size_t i = 1; i < phone.size(); i += 2) {
        pdu += (i + 1 < phone.size() ? phone[i + 1] : 'F'); pdu += phone[i];
    }
    pdu += gsm7 ? "0000" : "0008"; // PID 0; GSM-7 or UCS-2 DCS
    if (!gsm7) {
        if (concatenated) {
            hexByte(pdu, 6 + body.size() / 2);
            pdu += "050003"; hexByte(pdu, reference); hexByte(pdu, totalSegments); hexByte(pdu, sequence);
        } else hexByte(pdu, body.size() / 2);
        pdu += body;
        return pdu;
    }
    const size_t septets = body.size();
    const size_t bitOffset = concatenated ? 49 : 0; // 6-byte UDH plus one fill bit
    if (concatenated) {
        hexByte(pdu, 7 + septets); // TP-UDL is measured in septets for GSM-7
    } else hexByte(pdu, septets);
    // For GSM-7, the UDH is written into `packed` below; do not append it twice.
    std::string packed((bitOffset + septets * 7 + 7) / 8, '\0');
    if (concatenated) {
        packed[0] = 0x05; packed[1] = 0x00; packed[2] = 0x03;
        packed[3] = static_cast<char>(reference); packed[4] = static_cast<char>(totalSegments);
        packed[5] = static_cast<char>(sequence);
    }
    for (size_t i = 0; i < septets; ++i) {
        const uint8_t value = static_cast<uint8_t>(body[i]) & 0x7F;
        const size_t bit = bitOffset + i * 7;
        const size_t byte = bit / 8;
        const unsigned shift = bit % 8;
        packed[byte] = static_cast<char>(static_cast<uint8_t>(packed[byte]) | (value << shift));
        if (shift > 1 && byte + 1 < packed.size())
            packed[byte + 1] = static_cast<char>(static_cast<uint8_t>(packed[byte + 1]) | (value >> (8 - shift)));
    }
    for (unsigned char byte : packed) appendPackedByte(pdu, byte);
    return pdu;
}
} // namespace sms
