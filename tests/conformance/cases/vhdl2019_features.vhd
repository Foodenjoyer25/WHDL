-- @top tb
-- @std 2019
-- @ghdl skip Ubuntu's GHDL 4.1 package (used here and in CI) has no VHDL-2019 libraries
-- @why VHDL-2019: interface lists ending in a semicolon, conditional analysis directives on TOOL_TYPE, the empty record
entity tb is
  generic (N : natural := 3;);
end;
architecture sim of tb is
  type empty_t is record end record;
  function twice(x : integer;) return integer is begin return 2 * x; end;
begin
  process
    `if TOOL_TYPE = "SIMULATION" then
    constant where : string := "simulation";
    `else
    constant where : string := "elsewhere";
    `end if
    type arr is array (0 to 2) of integer;
    constant a : arr := (1, 2, 3);
  begin
    report "running in " & where & ", twice(N) = " & integer'image(twice(N));
    report "a = " & to_string(a(0)) & to_string(a(1)) & to_string(a(2));
    wait;
  end process;
end;
