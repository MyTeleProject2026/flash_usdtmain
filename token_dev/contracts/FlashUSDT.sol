// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

/*
 * MTP Test Dollar (TSTUSD) is a test-only TRC20-style token.
 * It is not Tether USD (USDT), is not affiliated with Tether, and has no
 * representation as a real-world stablecoin or redeemable asset.
 *
 * Minting is intentionally permissionless for this test-only asset so any
 * test wallet can exercise genuine on-chain mint transactions. This is not
 * suitable for real-value assets. A holder can burn only its own balance;
 * transferFrom still requires an explicit allowance.
 */
contract FlashUSDT {
    string public name = "MTP Test Dollar";
    string public symbol = "TSTUSD";
    uint8 public decimals = 6;
    uint256 public totalSupply;
    address public owner;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed tokenOwner, address indexed spender, uint256 value);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "TSTUSD: owner only");
        _;
    }

    constructor(uint256 initialSupply) {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
        _mint(msg.sender, initialSupply * (10 ** uint256(decimals)));
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        require(spender != address(0), "TSTUSD: zero spender");
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 permitted = allowance[from][msg.sender];
        require(permitted >= amount, "TSTUSD: allowance exceeded");
        allowance[from][msg.sender] = permitted - amount;
        emit Approval(from, msg.sender, permitted - amount);
        _transfer(from, to, amount);
        return true;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function burn(uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "TSTUSD: insufficient balance");
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
        emit Transfer(msg.sender, address(0), amount);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "TSTUSD: zero owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function _mint(address to, uint256 amount) internal {
        require(to != address(0), "TSTUSD: zero recipient");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(to != address(0), "TSTUSD: zero recipient");
        require(balanceOf[from] >= amount, "TSTUSD: insufficient balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}
