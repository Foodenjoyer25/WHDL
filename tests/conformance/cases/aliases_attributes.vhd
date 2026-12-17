-- @top tb
-- @why object aliases, slices through aliases, and the array, scalar and type attributes
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  type color is (red, green, blue, white);
  subtype rgb is color range red to blue;
  signal word : std_logic_vector(15 downto 0) := x"BEEF";
  alias hi : std_logic_vector(7 downto 0) is word(15 downto 8);
  alias lo_rev : std_logic_vector(0 to 7) is word(7 downto 0);
begin
  process
    variable v : bit_vector(3 to 9);
    variable first : integer := -1;
  begin
    for i in v'reverse_range loop if first < 0 then first := i; end if; end loop;
    report "hi = " & to_hstring(hi) & ", lo_rev(0) = " & std_logic'image(lo_rev(0));
    report "word: left " & integer'image(word'left) & ", right " & integer'image(word'right) & ", high " & integer'image(word'high) &
           ", length " & integer'image(word'length) & ", ascending " & boolean'image(word'ascending);
    report "v: low " & integer'image(v'low) & ", reverse_range first " & integer'image(first);
    report "color'pos(blue) = " & integer'image(color'pos(blue)) & ", val(1) = " & color'image(color'val(1)) &
           ", succ(red) = " & color'image(color'succ(red)) & ", rgb'high = " & color'image(rgb'high);
    report "integer'value(""-17"") + 1 = " & integer'image(integer'value("-17") + 1) & ", color'value(""white"") = " & color'image(color'value("white"));
    hi <= x"CA";
    wait for 1 ns;
    report "after writing hi: " & to_hstring(word);
    wait;
  end process;
end;
