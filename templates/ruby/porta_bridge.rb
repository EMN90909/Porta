# frozen_string_literal: true
# SPDX-License-Identifier: MIT
require "fiddle"
require "fiddle/import"

module PortaBridge
  module Lib
    extend Fiddle::Importer
    dlload ENV.fetch("PORTA_ARTIFACT", File.expand_path("libport.so", __dir__))
    NqonSlice = struct(["const uint8_t *ptr", "size_t len"])
    extern "NqonSlice NqonSlice(const uint8_t *, size_t)"
    extern "void noqeri_free(const uint8_t *, size_t)"
  end

  def self.call_porta(payload)
    buf = Fiddle::Pointer.to_ptr(payload.b)
    slice = Lib.NqonSlice(buf, payload.bytesize)
    begin
      return "".b if slice.len == 0
      slice.ptr[0, slice.len].b
    ensure
      Lib.noqeri_free(slice.ptr, slice.len)
    end
  end
end
