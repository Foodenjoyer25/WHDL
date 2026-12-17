-- @top tb
-- @why a synchronous RAM (array signal, read-during-write), initialised from a function, driven by a testbench procedure with signal parameters
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity ram is
  generic (AW : positive := 4; DW : positive := 8);
  port (clk, we : in std_logic; addr : in unsigned(AW - 1 downto 0); din : in std_logic_vector(DW - 1 downto 0);
        dout : out std_logic_vector(DW - 1 downto 0));
end;
architecture rtl of ram is
  type mem_t is array (0 to 2 ** AW - 1) of std_logic_vector(DW - 1 downto 0);
  function init return mem_t is
    variable m : mem_t;
  begin
    for i in m'range loop m(i) := std_logic_vector(to_unsigned(i * 3, DW)); end loop;
    return m;
  end;
  signal mem : mem_t := init;
begin
  process (clk) begin
    if rising_edge(clk) then
      if we = '1' then mem(to_integer(addr)) <= din; end if;
      dout <= mem(to_integer(addr));
    end if;
  end process;
end;

library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal clk, we : std_logic := '0';
  signal addr : unsigned(3 downto 0) := (others => '0');
  signal din, dout : std_logic_vector(7 downto 0);
  procedure cycle(signal c : out std_logic) is begin c <= '1'; wait for 5 ns; c <= '0'; wait for 5 ns; end;
  procedure write_word(signal c, w : out std_logic; signal a : out unsigned; signal d : out std_logic_vector;
                       constant at : natural; constant value : std_logic_vector) is
  begin
    a <= to_unsigned(at, a'length); d <= value; w <= '1'; cycle(c); w <= '0';
  end;
begin
  dut : entity work.ram port map (clk, we, addr, din, dout);
  process begin
    write_word(clk, we, addr, din, 2, x"AA");
    write_word(clk, we, addr, din, 7, x"55");
    for i in 0 to 8 loop
      addr <= to_unsigned(i, 4); cycle(clk);
      report "mem(" & integer'image(i) & ") = " & to_hstring(dout);
    end loop;
    wait;
  end process;
end;
