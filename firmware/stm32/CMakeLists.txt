# Build STM32 bang CMake: dung cho extension "STM32Cube for VS Code".
# Song song voi project STM32CubeIDE (.project/.cproject) - ca hai deu build duoc.
# Them file .c moi trong Core/Src se tu duoc build (GLOB), chi can chay lai Configure.
cmake_minimum_required(VERSION 3.22)

if(NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Debug)
endif()
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_EXTENSIONS ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

project(Smart_Parking_STM32 C ASM)
option(APP_SLOTS_WITH_DISTANCE "Include measured distances in SLOTS (requires backend A7)" OFF)

file(GLOB CORE_SRC   CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/Core/Src/*.c")
file(GLOB HAL_SRC    CONFIGURE_DEPENDS "${CMAKE_SOURCE_DIR}/Drivers/STM32F4xx_HAL_Driver/Src/*.c")
set(STARTUP_SRC "${CMAKE_SOURCE_DIR}/Core/Startup/startup_stm32f401retx.s")

add_executable(${PROJECT_NAME} ${CORE_SRC} ${HAL_SRC} ${STARTUP_SRC})

target_compile_definitions(${PROJECT_NAME} PRIVATE
    USE_HAL_DRIVER
    STM32F401xE
    $<$<BOOL:${APP_SLOTS_WITH_DISTANCE}>:APP_SLOTS_WITH_DISTANCE=1>
    $<$<CONFIG:Debug>:DEBUG>
)
target_include_directories(${PROJECT_NAME} PRIVATE
    Core/Inc
    Drivers/STM32F4xx_HAL_Driver/Inc
    Drivers/STM32F4xx_HAL_Driver/Inc/Legacy
    Drivers/CMSIS/Device/ST/STM32F4xx/Include
    Drivers/CMSIS/Include
)
target_link_options(${PROJECT_NAME} PRIVATE
    -T${CMAKE_SOURCE_DIR}/STM32F401RETX_FLASH.ld
    -Wl,-Map=${PROJECT_NAME}.map
    -Wl,--print-memory-usage
)

# Tao them file .bin (keo vao o NODE_F401RE de nap) va in kich thuoc
add_custom_command(TARGET ${PROJECT_NAME} POST_BUILD
    COMMAND ${CMAKE_OBJCOPY} -O binary $<TARGET_FILE:${PROJECT_NAME}> ${PROJECT_NAME}.bin
    COMMAND ${CMAKE_SIZE} $<TARGET_FILE:${PROJECT_NAME}>
)
