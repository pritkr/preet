cmake_minimum_required(VERSION 3.22.1)
project(preet_jni LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

get_filename_component(PREET_REPO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../.." ABSOLUTE)

add_library(preet_jni SHARED
    "${CMAKE_CURRENT_SOURCE_DIR}/preet_jni.c"
    "${PREET_REPO_ROOT}/packages/audio_rt/boost_limiter.c"
    "${PREET_REPO_ROOT}/packages/runtime/preet_host_registry.c"
)

target_include_directories(preet_jni PRIVATE
    "${PREET_REPO_ROOT}/packages/runtime"
    "${PREET_REPO_ROOT}/packages/audio_rt"
)

target_compile_options(preet_jni PRIVATE
    -Wall
    -Wextra
    -Werror
)

target_link_libraries(preet_jni PRIVATE m)

# Link the Blood v0.0.22 arm64-v8a cdylib when present.
set(PREET_CORE_SO
    "${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI}/libpreet_core.so"
    CACHE FILEPATH "Path to libpreet_core.so emitted by Blood v0.0.22"
)

if(EXISTS "${PREET_CORE_SO}")
    add_library(preet_core SHARED IMPORTED)
    set_target_properties(preet_core PROPERTIES IMPORTED_LOCATION "${PREET_CORE_SO}")
    target_link_libraries(preet_jni PRIVATE preet_core)
else()
    message(WARNING "libpreet_core.so not found at ${PREET_CORE_SO}; preet_jni will have unresolved preet_* symbols until Blood cdylib is provided.")
endif()
