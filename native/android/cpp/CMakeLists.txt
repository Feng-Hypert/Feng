cmake_minimum_required(VERSION 3.18.1)
project(feng_usb_audio LANGUAGES CXX)

add_library(feng_usb_audio SHARED
    feng_usb_audio.cpp
)

target_compile_features(feng_usb_audio PRIVATE cxx_std_17)
target_compile_options(feng_usb_audio PRIVATE
    -O3
    -fno-math-errno
    -Wall
    -Wextra
    -Wno-unused-parameter
    -fvisibility=hidden
)

# Android 15+ 16 KB page-size compatibility
target_link_options(feng_usb_audio PRIVATE
    -Wl,-z,max-page-size=16384
)

find_library(log-lib log)
target_link_libraries(feng_usb_audio PRIVATE ${log-lib})
