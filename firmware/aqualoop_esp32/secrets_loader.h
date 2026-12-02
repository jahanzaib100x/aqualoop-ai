#pragma once

// Loads local gitignored credentials safely.
// For automated compilation checks without real secrets, define
// AQUALOOP_COMPILE_CHECK_ONLY via compiler flags (-DAQUALOOP_COMPILE_CHECK_ONLY).

#if defined(AQUALOOP_COMPILE_CHECK_ONLY)
#include "../secrets.h.example"
#elif defined(__has_include)
#if __has_include("secrets.h")
#include "secrets.h"
#elif __has_include("../secrets.h")
#include "../secrets.h"
#else
#error "Missing secrets.h! Copy firmware/secrets.h.example to firmware/aqualoop_esp32/secrets.h (or firmware/secrets.h) and fill in your local Wi-Fi and device credentials."
#endif
#else
#include "secrets.h"
#endif
